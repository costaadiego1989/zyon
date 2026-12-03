import { generatedTextSchema } from "@zyon/contracts";
import { CostTracker, type OpenRouterChatRequest } from "@zyon/conversation-engine";
import { parseStructuredCompletion, reviewGeneratedText } from "../../../../shared/llm/semantic-review.js";
import { checkoutReviewInput, projectCheckoutToolEffect } from "./checkout-semantic-review.js";
import { checkoutReadCapabilities } from "../../domain/services/checkout-review-capabilities.js";
import { validCheckoutAgentBatch } from "../../domain/services/checkout-chat-tool-arguments.js";
import { meteredAiFetch } from "../../../../shared/ai-metering.js";
import { withAiMetering } from "../../../../shared/ai-metering.js";
/**
 * LangGraph Conversation Adapter — bridges the ConversationPort to LangGraph agent.
 *
 * Strategy:
 *   - If OPENROUTER_API_KEY is not set, fall back to deterministic engine.
 *   - Uses the LangGraph agent to orchestrate LLM + tools.
 *   - Applies safety validator on the output.
 *   - Returns only {message, objection} per ConversationPort contract.
 *
 * This adapter is OPTIONAL in the checkout module. If not wired, the
 * DeterministicConversationAdapter is used as the fallback.
 */

import { Injectable, Logger, Optional } from "@nestjs/common";
import {
  LangGraphChatAgent,
  OpenRouterProvider,
  buildChatTools,
  type ChatAgentDeps,
  type ToolHandlers,
  type Objection,
  generateDeterministicReply
} from "@zyon/conversation-engine";
import type { ConversationPort, ConversationReplyInput } from "../../domain/ports/conversation.port.js";

const OPENROUTER_MODEL = process.env.OPENROUTER_MODEL || "anthropic/claude-sonnet-4";
const AI_BUDGET_CENTS = parseInt(process.env.AI_BUDGET_CENTS || "500", 10);

@Injectable()
export class LangGraphConversationAdapter implements ConversationPort {
  private readonly logger = new Logger(LangGraphConversationAdapter.name);
  private deps?: ChatAgentDeps;
  private readHandlers: { searchCatalog?: unknown; checkShipping?: unknown; checkInventory?: unknown } = {};
  private fallback = (input: ConversationReplyInput) => Promise.resolve(generateDeterministicReply(input));

  constructor(
    @Optional()
    toolHandlers?: {
      searchCatalog?: (query: string, context: { merchantId: string; sessionId: string }) => Promise<unknown>;
      checkShipping?: (zip: string, context: { merchantId: string; sessionId: string }) => Promise<unknown>;
      checkInventory?: (sku: string, context: { merchantId: string; sessionId: string }) => Promise<unknown>;
      getBuyerHistory?: (context: { merchantId: string; sessionId: string }) => Promise<unknown>;
      applyDiscount?: (discount_percent: number, context: { merchantId: string; sessionId: string }) => Promise<unknown>;
    },
    @Optional() private readonly rawFetch?: typeof fetch,
  ) {
    const configured = toolHandlers;
    toolHandlers = configured ? {
      searchCatalog: typeof configured.searchCatalog === "function" ? configured.searchCatalog.bind(configured) : undefined,
      checkShipping: typeof configured.checkShipping === "function" ? configured.checkShipping.bind(configured) : undefined,
      checkInventory: typeof configured.checkInventory === "function" ? configured.checkInventory.bind(configured) : undefined,
      getBuyerHistory: typeof configured.getBuyerHistory === "function" ? configured.getBuyerHistory.bind(configured) : undefined,
      applyDiscount: typeof configured.applyDiscount === "function" ? configured.applyDiscount.bind(configured) : undefined,
    } : undefined;
    this.readHandlers = { searchCatalog: toolHandlers?.searchCatalog, checkShipping: toolHandlers?.checkShipping,
      checkInventory: toolHandlers?.checkInventory };
    if (!process.env.OPENROUTER_API_KEY) {
      // LLM provider not configured → use fallback always.
      return;
    }

    try {
      const provider = new OpenRouterProvider({
        apiKey: process.env.OPENROUTER_API_KEY, fetchFn: meteredAiFetch("checkout_agent", this.rawFetch ?? globalThis.fetch),
        baseUrl: process.env.OPENROUTER_BASE_URL || "https://openrouter.ai/api/v1",
        model: OPENROUTER_MODEL
      });

      const handlers: ToolHandlers = {
        searchCatalog: async ({ query }: { query: string }, context) => {
          return typeof toolHandlers?.searchCatalog === "function" ? toolHandlers.searchCatalog(query, context) : { unavailable: true };
        },
        checkShipping: async ({ zip }: { zip: string }, context) => {
          return typeof toolHandlers?.checkShipping === "function" ? toolHandlers.checkShipping(zip, context) : { unavailable: true };
        },
        checkInventory: async ({ sku }: { sku: string }, context) => {
          return typeof toolHandlers?.checkInventory === "function" ? toolHandlers.checkInventory(sku, context) : { unavailable: true };
        },
        getBuyerHistory: async (_args, context) => {
          return typeof toolHandlers?.getBuyerHistory === "function" ? toolHandlers.getBuyerHistory(context) : { unavailable: true };
        },
        applyDiscount: async ({ discount_percent }: { discount_percent: number }, context) => {
          return (
            toolHandlers?.applyDiscount?.(discount_percent, context) ?? {
              approved: false,
              discount_percent,
              reason: "no_handler"
            }
          );
        }
      };

      const deps: ChatAgentDeps = {
        provider,
        tools: buildChatTools(),
        toolHandlers: Object.fromEntries(Object.entries(handlers).map(([name, handle]) => [name, async (args: unknown, context: unknown) => {
          const toolNames: Record<string, string> = { searchCatalog: "search_catalog", checkShipping: "check_shipping", checkInventory: "check_inventory",
            getBuyerHistory: "get_buyer_history", applyDiscount: "apply_discount" };
          const tool = toolNames[name];
          const raw = await handle(args, context);
          return projectCheckoutToolEffect(tool!, { ok: true, data: raw })?.result ?? { unavailable: true };
        }])) as unknown as ToolHandlers,
        model: OPENROUTER_MODEL,
        budgetCents: AI_BUDGET_CENTS,
        safety: {
          isSafe: () => ({ safe: false })
        },
        systemPrompt: this.buildSystemPrompt()
      };

      this.deps = deps;
    } catch (error: unknown) {
      this.logger.error("agent.init.failed", { error: error instanceof Error ? error.message : String(error) });
    }
  }

  async reply(input: ConversationReplyInput): Promise<{ message: string; objection: Objection }> {
    input = structuredClone(input);
    return withAiMetering({ merchantId: input.merchantId!, conversationId: input.sessionId, source: "checkout_agent" }, async () => {
    // If LangGraph agent is not configured, use deterministic fallback.
    if (!this.deps || !input.merchantId || !input.sessionId) {
      return this.fallback(input);
    }

    try {
      const history = (input.history ?? []).map((turn) => ({
        role: turn.role === "buyer" ? ("user" as const) : ("assistant" as const),
        content: turn.text
      }));

      const effects: unknown[] = [], baseProvider = this.deps.provider;
      const capabilities = checkoutReadCapabilities((this.deps.tools ?? []).map(tool => tool.name), {
        merchantId: input.merchantId, sessionId: input.sessionId, publicHandlers: this.readHandlers,
      });
      let reviewedCandidate: string | undefined;
      const tracker = new CostTracker({ budgetCents: AI_BUDGET_CENTS, model: OPENROUTER_MODEL });
      const generationProvider = { chat: async (request: OpenRouterChatRequest) => {
        const wire = await baseProvider.chat({ ...request, responseFormat: { type: "json_object" }, signal: AbortSignal.timeout(15_000),
          messages: [{ role: "system", content: "Responda somente JSON {schemaVersion:1,message:string} quando não chamar ferramentas." }, ...request.messages] });
        tracker.record(wire.usage);
        if (wire.toolCalls?.length && !validCheckoutAgentBatch(wire.toolCalls)) return { ...wire, content: "", toolCalls: [] };
        return wire.toolCalls?.length ? wire : { ...wire, content: parseStructuredCompletion(wire, generatedTextSchema)?.message ?? "" };
      } } as OpenRouterProvider;
      const agent = new LangGraphChatAgent({ ...this.deps, provider: generationProvider, safety: { isSafe: async candidate => {
        const decision = await reviewGeneratedText(request => baseProvider.chat(request), checkoutReviewInput(input, candidate, effects, capabilities),
          { budget: { tracker, reservedCents: 0 } });
        reviewedCandidate = decision.allowed ? decision.candidate : undefined;
        return { safe: decision.allowed, reason: decision.reason, buyerObjection: decision.buyerObjection };
      } } });
      const result = await agent.run({
        sessionId: input.sessionId ?? "checkout_session",
        merchantId: input.merchantId ?? "checkout",
        userMessage: input.userMessage,
        history,
        callbacks: { onToolResult: (name, raw) => {
          // History can contain private customer data. Only its aggregate is usable.
          const projected = projectCheckoutToolEffect(name, raw);
          if (projected) effects.push(projected);
        } },
        systemPrompt: this.buildContextualSystemPrompt(input)
      });

      // The SDK's generic fallback has no native checkout stage context.
      // Only the exact admitted candidate may bypass our native fallback.
      if (result.message !== reviewedCandidate) return this.fallback(input);
      return {
        message: result.message,
        objection: result.objection as Objection
      };
    } catch (error: unknown) {
      // On any agent error (budget exhausted, provider error, etc.), fall back.
      this.logger.warn("agent.error.fallback", { reason: "provider_or_review_failure" });
      return this.fallback(input);
    }

    });
  }

  private buildSystemPrompt(): string {
    return [
      "Você é um assistente de checkout especializado.",
      "Ajude o comprador de forma breve, direta e focada em finalizar a compra.",
      "NUNCA autorize descontos — apenas proponha via ferramenta apply_discount para que o rules-engine valide.",
      "NUNCA mencione termos comerciais não autorizados.",
      "Use texto puro — sem markdown."
    ].join("\n");
  }

  private buildContextualSystemPrompt(input: ConversationReplyInput): string {
    const base = this.buildSystemPrompt();
    const parts = [base];

    if (input.merchantName) {
      parts.push(`Loja: ${input.merchantName}`);
    }
    if (input.stage) {
      parts.push(`Etapa: ${input.stage}`);
    }
    if (input.missingFields?.length) {
      parts.push(`Dados faltando: ${input.missingFields.join(", ")}`);
    }
    if (input.authorizedOffer?.approved) {
      parts.push(
        `Oferta autorizada: ${input.authorizedOffer.type} = ${input.authorizedOffer.value}. Proponha se apropriado.`
      );
    }
    if (input.merchantRules?.length) {
      parts.push("");
      parts.push("REGRAS DO MERCHANT (siga durante o checkout — primeira que encaixar é a que vale):");
      input.merchantRules.forEach((r, i) => parts.push(`${i + 1}. ${r}`));
      parts.push("IMPORTANTE: Proponha via ferramenta apply_discount para que o rules-engine valide.");
    }

    return parts.join("\n");
  }
}
