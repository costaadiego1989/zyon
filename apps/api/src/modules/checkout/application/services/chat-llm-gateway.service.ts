import { withAiMetering } from "../../../../shared/ai-metering.js";
import { meteredAiFetch } from "../../../../shared/ai-metering.js";
import { Injectable, Logger, Optional } from "@nestjs/common";
import { OpenRouterProvider } from "@zyon/conversation-engine";
import { generatedTextSchema, type SemanticReviewInput } from "@zyon/contracts";
import { parseStructuredCompletion, reviewGeneratedText } from "../../../../shared/llm/semantic-review.js";
import { parseCheckoutToolBatch } from "../../domain/services/checkout-chat-tool-arguments.js";
import { providerRequestOptions } from "../../../../shared/llm/provider-request-options.js";
import { assertCheckoutChatBaseline, checkoutContractHash, type CheckoutChatBaseline } from "../../domain/services/checkout-chat-baseline.js";
import { checkoutChatProviders, CHECKOUT_CHAT_SAMPLING } from "../../infrastructure/adapters/checkout-chat-provider.js";
import { checkoutChatTools, buildCheckoutChatPrompt, buildBuyerIntentContext,
  type CheckoutChatPromptInput, type LlmToolDefinition, type BuyerIntentPromptContext,
  type LlmMessage, type LlmCallResult } from "../../domain/services/checkout-chat-prompt.js";
export type { LlmToolDefinition, BuyerIntentPromptContext, LlmMessage, LlmCallResult } from "../../domain/services/checkout-chat-prompt.js";

export type PinnedChatUsage = { prompt_tokens: number; completion_tokens: number; total_tokens: number };
export type PinnedChatResult = (
  | { outcome: "provider_completed"; result: LlmCallResult }
  | { outcome: "provider_not_dispatched" | "provider_failed" | "provider_unknown" }
) & { usage?: PinnedChatUsage; providerEventId?: string };

/**
 * Gateway to local/cloud LLM providers.
 * Single Responsibility: send messages + tools to an LLM and return raw response.
 */
@Injectable()
export class ChatLlmGatewayService {
  private readonly logger = new Logger(ChatLlmGatewayService.name);
  private readonly reviewProviders = new WeakMap<LlmCallResult, OpenRouterProvider>();
  constructor(@Optional() private readonly rawFetch?: typeof fetch) {}

  async reviewText(result: LlmCallResult, input: SemanticReviewInput) {
    const provider = this.reviewProviders.get(result);
    return withAiMetering({ merchantId: input.merchantId, conversationId: input.sessionId, source: "checkout_chat" }, () =>
      reviewGeneratedText(provider ? request => provider.chat({ messages: request.messages, responseFormat: request.responseFormat,
        signal: request.signal, temperature: request.temperature, maxTokens: request.maxTokens }) : undefined, input));
  }

  /** A reserved strategy review uses the exact captured route, one attempt and
   * measured provider evidence. Unknown counters never become zero-cost usage. */
  async reviewPinnedText(merchantId: string, baseline: CheckoutChatBaseline, input: SemanticReviewInput) {
    return withAiMetering({ merchantId, conversationId: input.sessionId, source: "checkout_strategy" }, async () => {
      let evidence: PinnedChatResult = { outcome: "provider_not_dispatched" };
      let route: ReturnType<typeof checkoutChatProviders>[number] | undefined;
      try {
        assertCheckoutChatBaseline(baseline, merchantId);
        const routes = checkoutChatProviders(); route = routes[0];
        if (input.merchantId !== merchantId || process.env.REVENUE_CHECKOUT_CONTRACT_ENABLED !== "true"
          || process.env.CHECKOUT_BEHAVIOR_REVISION !== baseline.runtimeRevision || !process.env.CHECKOUT_LLM_PROVIDER?.trim()
          || routes.length !== 1 || !route || checkoutContractHash({ name: route.name, model: route.model,
            endpointHash: checkoutContractHash(route.url), timeoutMs: route.timeoutMs }) !== checkoutContractHash(baseline.provider)) route = undefined;
      } catch { route = undefined; }
      const selected = route;
      const provider = selected ? new OpenRouterProvider({ apiKey: selected.key, model: selected.model,
        baseUrl: selected.url.slice(0, -"/chat/completions".length), fetchFn: async (url, init) => {
          init?.signal?.throwIfAborted(); evidence = { outcome: "provider_unknown" };
          const response = await meteredAiFetch("checkout_chat", this.rawFetch ?? globalThis.fetch)(url, { ...init, redirect: "error",
            body: JSON.stringify({ ...JSON.parse(String(init?.body)), ...providerRequestOptions(selected.url, selected.model) }),
            signal: AbortSignal.any([init!.signal!, AbortSignal.timeout(selected.timeoutMs)]) });
          if (!response.ok) return response;
          const payload: any = await readBoundedProviderResponse(response);
          evidence = { outcome: "provider_unknown", ...parsePinnedUsage(payload, selected.model) };
          if (payload?.model !== selected.model) throw new Error("STRATEGY_REVIEW_MODEL_CONFLICT");
          return Response.json(payload);
        } }) : undefined;
      const decision = await reviewGeneratedText(provider ? request => provider.chat(request) : undefined, input);
      return { decision, evidence };
    });
  }

  getTools(): LlmToolDefinition[] { return checkoutChatTools(); }

  buildSystemPrompt(opts: CheckoutChatPromptInput): string { return buildCheckoutChatPrompt(opts); }

  buildBuyerIntentContext(intent?: BuyerIntentPromptContext): string | undefined { return buildBuyerIntentContext(intent); }

  /** One attempt against the captured route. Never falls back or retries an
   * uncertain request. This returns provider evidence, not a safe buyer reply. */
  async callPinned(merchantId: string, baseline: CheckoutChatBaseline, messages: LlmMessage[]): Promise<PinnedChatResult> {
    return withAiMetering({ merchantId, source: "checkout_strategy" }, async () => {
    try { assertCheckoutChatBaseline(baseline, merchantId); }
    catch { return { outcome: "provider_not_dispatched" }; }
    const routes = checkoutChatProviders();
    const route = routes[0];
    if (process.env.REVENUE_CHECKOUT_CONTRACT_ENABLED !== "true"
      || process.env.CHECKOUT_BEHAVIOR_REVISION !== baseline.runtimeRevision
      || !process.env.CHECKOUT_LLM_PROVIDER?.trim() || routes.length !== 1 || !route
      || checkoutContractHash({ name: route.name, model: route.model,
        endpointHash: checkoutContractHash(route.url), timeoutMs: route.timeoutMs }) !== checkoutContractHash(baseline.provider)) {
      return { outcome: "provider_not_dispatched" };
    }
    const controller = new AbortController();
    // Keep the deadline active through body consumption, not just HTTP headers.
    const timer = setTimeout(() => controller.abort(), route.timeoutMs);
    try {
      const response = await meteredAiFetch("checkout_chat")(route.url, {
        method: "POST", redirect: "error",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${route.key}` },
        body: JSON.stringify({ model: route.model, messages, tools: baseline.tools, ...baseline.sampling,
          ...providerRequestOptions(route.url, route.model) }),
        signal: controller.signal,
      });
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        return { outcome: [400, 401, 403, 404, 422, 429].includes(response.status)
          ? "provider_failed" : "provider_unknown" };
      }
      const payload = await readBoundedProviderResponse(response);
      const result = parsePinnedChatResult(payload, baseline);
      const usage = parsePinnedUsage(payload, baseline.provider.model);
      return result ? { outcome: "provider_completed", result, ...usage } : { outcome: "provider_unknown", ...usage };
    } catch {
      // A network error/timeout does not prove the provider did not process it.
      return { outcome: "provider_unknown" };
    } finally { clearTimeout(timer); }

    });
  }

  /** Call the same ordered provider routes captured by baseline inspection. */
  async call(messages: LlmMessage[], tools: LlmToolDefinition[]): Promise<LlmCallResult | null> {
    const selected = process.env.CHECKOUT_LLM_PROVIDER?.trim().toLowerCase();
    if (selected && !["local", "openrouter", "openai", "deepseek"].includes(selected)) {
      this.logger.warn("checkout_llm_provider_invalid", { provider: selected });
      return null;
    }
    for (const provider of checkoutChatProviders()) {
      const result = await this.callProvider(provider.url, provider.key, provider.model, messages, tools, provider.timeoutMs);
      if (result) return result;
    }

    return null;
  }

  private async callProvider(
    url: string,
    key: string,
    model: string,
    messages: LlmMessage[],
    tools: LlmToolDefinition[],
    timeoutMs: number,
  ): Promise<LlmCallResult | null> {
    try {
      const provider = new OpenRouterProvider({ apiKey: key, model, baseUrl: url.slice(0, -"/chat/completions".length),
        fetchFn: (input, init) => meteredAiFetch("checkout_chat", this.rawFetch ?? globalThis.fetch)(input,
          { ...init, body: JSON.stringify({ ...JSON.parse(String(init?.body)), ...providerRequestOptions(url, model) }) }) });
      const decoded = await provider.chat({ messages: [{ role: "system", content: JSON.stringify({ id: "checkout.generated-reply", version: 2,
        task: "Se responder em texto, retorne somente JSON {schemaVersion:1,message:string}. Ferramentas seguem seus contratos.",
        privacyPolicy: { preventiveAdvicePermitted: true, requireAuthorizedFactsForPolicyClaims: true, inventSecurityGuarantees: false },
        privacyGuidance: "Dê conselhos preventivos como não compartilhar senha ou CVV. Só afirme como a loja usa, armazena ou protege dados quando a política autorizada correspondente estiver presente. Não invente criptografia, certificações, uso exclusivo de dados ou garantia de segurança." }) }, ...messages],
        tools: tools as any, responseFormat: { type: "json_object" }, maxTokens: 600,
        temperature: 0.3, signal: AbortSignal.timeout(timeoutMs) });
      // An invalid completed response cannot trigger a different provider.
      if (decoded.outputError) return { content: null, toolCalls: [] };
      const calls = (decoded.toolCalls ?? []).map(call => ({ id: call.id, type: "function", function: { name: call.name, arguments: JSON.stringify(call.args) } }));
      if (!parseCheckoutToolBatch(calls)) return { content: null, toolCalls: [] };
      let content = parseStructuredCompletion(decoded, generatedTextSchema)?.message ?? null;
      if (calls.length && decoded.finishReason === "tool_calls" && decoded.usageKnown === true && decoded.content) {
        try { const text = generatedTextSchema.safeParse(JSON.parse(decoded.content)); if (text.success) content = text.data.message; } catch { /* no prose repair */ }
      }
      const result = { content, toolCalls: calls };
      this.reviewProviders.set(result, provider);
      return result;
    } catch { return null; }
  }
}

/** Token evidence is separate from valid content. A charged but unusable reply
 * still has cost; absent/invalid counters must never be synthesized as zero. */
function parsePinnedUsage(payload: any, model: string): { usage?: PinnedChatUsage; providerEventId?: string } {
  if (payload?.model !== model) return {};
  const counts = payload?.usage;
  if (!counts || [counts.prompt_tokens, counts.completion_tokens, counts.total_tokens]
    .some(value => !Number.isSafeInteger(value) || value < 0 || value > 2_147_483_647)
    || counts.prompt_tokens + counts.completion_tokens !== counts.total_tokens) return {};
  return { usage: { prompt_tokens: counts.prompt_tokens, completion_tokens: counts.completion_tokens, total_tokens: counts.total_tokens },
    ...(typeof payload.id === "string" && /^[a-zA-Z0-9_.:-]{1,200}$/.test(payload.id) ? { providerEventId: payload.id } : {}) };
}

async function readBoundedProviderResponse(response: Response): Promise<unknown> {
  if (!response.body) throw new Error("EMPTY_PROVIDER_BODY");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 200_000) throw new Error("PROVIDER_BODY_TOO_LARGE");
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}

function parsePinnedChatResult(payload: any, baseline: CheckoutChatBaseline): LlmCallResult | undefined {
  // Exact provider model IDs are required for the pilot; moving aliases cannot
  // establish which behavior answered. Missing/mismatched evidence is uncertain.
  if (payload?.model !== baseline.provider.model || !Array.isArray(payload.choices) || payload.choices.length !== 1) return;
  const choice = payload.choices[0];
  const message = choice?.message;
  if (!message || message.role !== "assistant" || message.refusal
    || (message.content != null && typeof message.content !== "string")) return;
  const content = message.content?.trim() || null;
  const calls = message.tool_calls ?? [];
  if (!Array.isArray(calls) || calls.length > 16 || (!content && !calls.length)
    || choice.finish_reason !== (calls.length ? "tool_calls" : "stop")) return;
  const names = new Set(baseline.tools.map(t => t.function.name));
  for (const call of calls) {
    if (call?.type !== "function" || !names.has(call.function?.name) || typeof call.function?.arguments !== "string") return;
    try {
      const args = JSON.parse(call.function.arguments);
      if (!args || typeof args !== "object" || Array.isArray(args)) return;
    } catch { return; }
  }
  return parseCheckoutToolBatch(calls) ? { content, toolCalls: calls } : undefined;
}
