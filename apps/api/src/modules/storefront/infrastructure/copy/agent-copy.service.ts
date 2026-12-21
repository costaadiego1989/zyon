import type { OpenRouterProvider, OpenRouterChatRequest } from "@zyon/conversation-engine";
import type { NudgeCopyInput, ReviewedNudgeCopy } from "../../domain/ports/conversation.port.js";
import { variantCopyInputSchema, nudgeCopyInputSchema, variantCopyOutputSchema, nudgeCopyOutputSchema,
  copyJsonSchema, nudgeOfferSuffix } from "../../domain/contracts/storefront-copy.schemas.js";
import { idleFallback, safeCopyFallback } from "../../domain/services/storefront-copy-policy.js";
import { parseStructuredCompletion, reviewGeneratedText } from "../../../../shared/llm/semantic-review.js";
import { semanticReviewJsonSchema } from "@zyon/contracts";
import { storefrontCopyPromptV1, storefrontNudgePromptV1 } from "../../domain/prompts/storefront-copy.v1.js";
import { observeStorefrontChat, recordStorefrontDecision } from "../observability/storefront-observation.js";

// Drop contact details before generation and never forward a leaked candidate for review.
const personalData = /(?:\p{N}[\s().+\-]*){6}|@|[/\\]|\.[a-z]{2,}\b/iu;

function idleStyle(value?: string): string | undefined {
  const style = value?.trim();
  if (!style || !personalData.test(style)) return style;
  return style.split(/[;,\n·]/u).filter(part => !personalData.test(part)).join(" ").trim();
}

export class AgentCopyService {
  constructor(private readonly copyProvider: Pick<OpenRouterProvider, "chat">,
    private readonly options: { structuredOutputMode?: "json_object" | "json_schema"; model?: string } = {}) {}

  async generateVariantCopy(
    experimentSystemPrompt: string | undefined,
    instruction: string,
    fallback: string,
    scope?: { merchantId: string; sessionId: string },
  ): Promise<string> {
    const safeFallback = safeCopyFallback(fallback);
    const parsed = variantCopyInputSchema.safeParse({ experimentSystemPrompt, instruction, fallback });
    if (!parsed.success || !parsed.data.experimentSystemPrompt?.trim() || !scope?.merchantId || !scope.sessionId) return safeFallback;
    try {
      const result = await observeStorefrontChat(this.copyProvider, {
        messages: [
          { role: "system", content: JSON.stringify(storefrontCopyPromptV1) },
          { role: "user", content: JSON.stringify({ styleReference: parsed.data.experimentSystemPrompt, instruction: parsed.data.instruction }) },
        ],
        responseFormat: this.responseFormat("storefront_copy_v1", variantCopyOutputSchema),
        temperature: 0.3,
        maxTokens: 220,
        signal: AbortSignal.timeout(15_000),
      }, "copy", "variant", this.options.model);
      const output = parseStructuredCompletion(result, variantCopyOutputSchema);
      const message = output?.message;
      if (!message) recordStorefrontDecision("validation", "fallback", "invalid_output", { phase: "variant" });
      return message && (await this.reviewCopy(message, parsed.data.instruction, "variant", scope)).allowed ? message : safeFallback;
    } catch {
      recordStorefrontDecision("validation", "fallback", "exception", { phase: "variant" });
      return safeFallback;
    }
  }

  async generateNudge(input: NudgeCopyInput): Promise<string> {
    const result = await this.prepareNudge(input);
    return typeof result === "string" ? result : result.message + (result.offerIndex === null ? "" : nudgeOfferSuffix(input.availableOffers[result.offerIndex]));
  }

  async prepareNudge(input: NudgeCopyInput): Promise<ReviewedNudgeCopy | string> {
    const safeFallback = safeCopyFallback(input?.fallback);
    const parsed = nudgeCopyInputSchema.safeParse(input);
    if (!parsed.success) return safeFallback;
    const context = parsed.data;
    // A public listing alone proves no entitlement for the current cart.
    if (context.idleChannel) context.availableOffers = [];
    const reference = context.idleChannel ? context.agentTone : context.experimentSystemPrompt?.trim() || context.agentTone;
    const styleReference = idleStyle(reference);
    const fallback = context.idleChannel ? idleFallback(context.stage) : safeFallback;
    if (!styleReference || context.availableOffers.some(offer => personalData.test(offer))) return fallback;
    const deadline = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeout = new Promise<string>(resolve => {
        timer = setTimeout(() => { deadline.abort(); resolve(fallback); }, 15_000);
      });
      return await Promise.race([this.composeNudge(context, styleReference, fallback, deadline.signal), timeout]);
    } finally { clearTimeout(timer); }
  }

  private async composeNudge(context: NudgeCopyInput, styleReference: string, safeFallback: string, signal: AbortSignal) {
    try {
      const result = await observeStorefrontChat(this.copyProvider, {
        messages: [
          { role: "system", content: JSON.stringify(storefrontNudgePromptV1) },
          { role: "user", content: JSON.stringify({ styleReference, trigger: context.trigger,
            stage: context.stage ?? "browsing", availableOffers: context.availableOffers }) },
        ],
        responseFormat: this.responseFormat("storefront_nudge_v1", nudgeCopyOutputSchema),
        temperature: 0.3, maxTokens: 220,
        signal,
      }, "copy", "nudge", this.options.model);
      if (signal.aborted) return safeFallback;
      const output = parseStructuredCompletion(result, nudgeCopyOutputSchema);
      if (!output) { recordStorefrontDecision("validation", "fallback", "invalid_output", { phase: "nudge" }); return safeFallback; }
      const message = output.message.split(/\s+/u).length <= 18 ? output.message : undefined;
      if (!message || personalData.test(message)) { recordStorefrontDecision("validation", "fallback", "safety_rejected", { phase: "nudge" }); return safeFallback; }
      const index = output.offerIndex;
      const offer = index === null ? undefined : context.availableOffers[index];
      if (index !== null && !offer) {
        recordStorefrontDecision("validation", "fallback", "invalid_output", { phase: "nudge" });
        return safeFallback;
      }
      const task = context.stage === "cart" ? "Ajude o comprador a revisar o carrinho da loja."
        : "Ajude o comprador a escolher produtos da loja.";
      const review = await this.reviewCopy(message, task, "nudge", { merchantId: context.merchantId, sessionId: context.reviewRequestId ?? "storefront-nudge" }, context.availableOffers, signal);
      if (!review.allowed || signal.aborted) return safeFallback;
      return { schemaVersion: 1 as const, merchantId: context.merchantId, requestId: context.reviewRequestId ?? review.reviewId,
        reviewId: review.reviewId, message, offerIndex: index };
    } catch { recordStorefrontDecision("validation", "fallback", "exception", { phase: "nudge" }); return safeFallback; }
  }

  /** Independent semantic decision: JSON format/commercial patterns alone do not
   * establish that a generated answer belongs to this store. No tool execution,
   * repair or alternate provider is allowed on rejection/uncertainty. */
  private async reviewCopy(candidate: string, task: string, phase: "variant" | "nudge",
    scope: { merchantId: string; sessionId: string }, offers: string[] = [], signal?: AbortSignal) {
    const result = await reviewGeneratedText(request => {
      const prompt = JSON.parse(request.messages[0].content);
      return observeStorefrontChat(this.copyProvider, { ...request,
        messages: [{ role: "system", content: JSON.stringify({ ...prompt, id: "storefront.copy-review" }) }, ...request.messages.slice(1)],
        responseFormat: this.options.structuredOutputMode === "json_schema"
          ? { type: "json_schema", json_schema: { name: "commerce_semantic_review_v1", strict: true, schema: semanticReviewJsonSchema } }
          : request.responseFormat }, "copy", phase, this.options.model);
    }, { schemaVersion: 1, scope: "storefront", kind: "reply", ...scope, contextVersion: "microcopy-v2", candidate, userRequest: task,
      policy: { neutralMicrocopy: true, noCommercialClaims: true, listingIsAuthorization: false, offerRenderedByBackend: true },
      facts: offers.map((offer, index) => ({ id: `offer:${index}`, source: "listed_public_offer", ...scope,
        entity: { offerId: String(index) }, value: { description: offer, status: "listed" } })) }, { signal });
    const allowed = result.allowed;
    if (!allowed) recordStorefrontDecision("validation", "fallback", "safety_rejected", { phase });
    return result;
  }

  private responseFormat(name: string, schema: typeof variantCopyOutputSchema | typeof nudgeCopyOutputSchema): NonNullable<OpenRouterChatRequest["responseFormat"]> {
    return this.options.structuredOutputMode === "json_schema"
      ? { type: "json_schema", json_schema: { name, strict: true, schema: copyJsonSchema(schema) } }
      : { type: "json_object" };
  }
}
