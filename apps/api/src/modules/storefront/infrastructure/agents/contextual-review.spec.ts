import test from "node:test";
import assert from "node:assert/strict";
import { StorefrontLangGraphAgent } from "./store-langgraph-agent.js";
import { AgentCopyService } from "../copy/agent-copy.service.js";
import { GenerateNudgeUseCase } from "../../application/use-cases/generate-nudge.use-case.js";
import { StorefrontConversationAdapter } from "../adapters/storefront-conversation.adapter.js";
import { OpenRouterProvider, CostTracker } from "@zyon/conversation-engine";
import { reviewStorefrontReply } from "../copy/storefront-semantic-review.js";
import { configureAiMetering, meteredAiFetch, withAiMetering } from "../../../../shared/ai-metering.js";

const usage = { promptTokens: 20, completionTokens: 10, totalTokens: 30 };
function fixture(candidate: string, verdict: string, write = false) {
  let writes = 0, main = 0;
  const calls: any[] = [], delivered: string[] = [];
  const provider = { chat: async (request: any) => {
    calls.push(request); const prompt = JSON.parse(request.messages[0].content);
    if (prompt.id === "storefront.intent") return { content: JSON.stringify({ schemaVersion: 2, domain: "STORE_COMMERCE",
      intent: "COMPLEX_QUESTION", confidence: 0.99, requiresTool: false, needsProductDiscovery: false }), usage, finishReason: "stop", usageKnown: true };
    if (prompt.id === "storefront.reply-review") {
      const input = JSON.parse(request.messages[1].content);
      return { content: JSON.stringify({ schemaVersion: 1, reviewId: input.reviewId, verdict, confidence: 0.99,
        reason: verdict === "ALLOW" ? "SUPPORTED" : "UNSUPPORTED_CLAIM", claims: [] }), usage, usageKnown: true, finishReason: "stop" };
    }
    if (++main === 1) return { content: "", usage, toolCalls: [{ id: "actual-call", name: write ? "add_item_to_cart" : "list_promotions",
      args: write ? { variantId: "v1", quantity: 1 } : {} }] };
    return { content: JSON.stringify({ schemaVersion: 1, message: candidate }), usage, usageKnown: true, finishReason: "stop" };
  } };
  const agent = new StorefrontLangGraphAgent({ provider: provider as never, structuredRouting: true, toolHandlers: {
    listPromotions: async () => ({ coupons: [{ code: "COND", type: "percent", value: 10, description: "Acima de R$500", minCartValue: 500, expiresAt: null }], promotions: [] }),
    addItemToCart: async () => { writes++; return { cartId: "s", items: [{ variantId: "v1", name: "Cacau 70%", quantity: 1, unitPrice: 20, lineTotal: 20 }], total: 20, itemCount: 1 }; },
  } as never });
  return { calls, delivered, writes: () => writes, run: () => agent.run({ merchantId: "m", sessionId: "s", cartId: "s", history: [], storeCategory: "food",
    userMessage: write ? "Adicionar produto ao carrinho [variantId:v1]" : "Como funcionam as condições da loja?", callbacks: { onToken: value => { delivered.push(value); } } }) };
}

test("contextual storefront reviews listed conditions without granting an applied discount", async () => {
  const f = fixture("Não oferecemos frete grátis. O cupom listado exige compra acima de R$500.", "ALLOW");
  assert.equal((await f.run()).message, "Não oferecemos frete grátis. O cupom listado exige compra acima de R$500.");
  const request = f.calls.find(value => JSON.parse(value.messages[0].content).id === "storefront.reply-review");
  const input = JSON.parse(request.messages[1].content);
  assert.equal(input.merchantId, "m"); assert.equal(input.sessionId, "s");
  assert.ok(input.facts.some((fact: any) => fact.callId === "actual-call" && JSON.stringify(fact.value).includes("COND")));
  assert.equal(input.policy.listingIsAuthorization, false); assert.equal(f.writes(), 0);
});

test("contextual storefront rejected narration preserves a completed add once and never streams the rejected candidate", async () => {
  const candidate = "A entrega ocorrerá sem cobrança e o preço foi reduzido.", f = fixture(candidate, "REJECT", true);
  const result = await f.run();
  assert.equal(f.writes(), 1); assert.equal(result.message, "Produto adicionado ao carrinho.");
  assert.deepEqual(f.delivered, [result.message]); assert.equal(JSON.stringify(result).includes(candidate), false);
  assert.ok(result.blocks.some(block => block.type === "cart_add_result" && block.data.status === "succeeded"));
  const request = f.calls.find(value => JSON.parse(value.messages[0].content).id === "storefront.reply-review");
  assert.ok(JSON.parse(request.messages[1].content).facts.some((fact: any) => fact.entity.variantId === "v1" && fact.value.unitPrice === 20));
});

test("contextual storefront nudge consumes a scoped review receipt and renders only the captured backend offer", async () => {
  for (const verdict of ["ALLOW", "REJECT"]) {
    const calls: any[] = [];
    const copy = new AgentCopyService({ chat: async request => {
      calls.push(request);
      const prompt = JSON.parse(request.messages[0].content!);
      if (prompt.id === "storefront.nudge") return { content: JSON.stringify({ schemaVersion: 1, message: "Vamos escolher?", offerIndex: 0 }), usage, finishReason: "stop", usageKnown: true };
      const input = JSON.parse(request.messages[1].content!);
      return { content: JSON.stringify({ schemaVersion: 1, reviewId: input.reviewId, verdict, confidence: 0.99,
        reason: verdict === "ALLOW" ? "SUPPORTED" : "UNSUPPORTED_CLAIM", claims: [] }), usage, usageKnown: true, finishReason: "stop" };
    } });
    const useCase = new GenerateNudgeUseCase({ generateNudge: input => copy.prepareNudge(input) } as never,
      { promptExperiment: { findFirst: async () => null }, agentRule: { findFirst: async () => ({ identity: { tone: "friendly" } }) },
        checkoutSetting: { findUnique: async () => null } } as never,
      { findAllByMerchant: async () => [{ snapshot: () => ({ code: "WELCOME", status: "active", discount_type: "percent", discount_value: 10,
        min_cart_total: 100, max_usages: null, strategy_incentive_execution_id: null }) }] } as never);
    const result = await useCase.execute({ merchant_id: "m", trigger: "idle_30_seconds", fallback: "O transporte fica por conta da loja." });
    assert.equal(result.message, verdict === "ALLOW" ? "Vamos escolher? Confira as condições: cupom WELCOME com 10% de desconto (em compras acima de R$100)." : "Posso ajudar você a escolher?");
    assert.equal(calls.length, 2);
    const input = JSON.parse(calls[1].messages[1].content!);
    assert.equal(input.policy.listingIsAuthorization, false); assert.equal(input.facts[0].value.status, "listed");
  }
});

test("contextual storefront refuses unreviewed or stale nudge port output without lexical grading", async () => {
  for (const value of ["O transporte fica por conta da loja.", { schemaVersion: 1, message: "Vamos escolher?", merchantId: "other", requestId: "stale" }]) {
    const useCase = new GenerateNudgeUseCase({ generateNudge: async () => value } as never,
      { promptExperiment: { findFirst: async () => null }, agentRule: { findFirst: async () => ({ identity: { tone: "friendly" } }) },
        checkoutSetting: { findUnique: async () => null } } as never);
    assert.deepEqual(await useCase.execute({ merchant_id: "m", trigger: "idle_30_seconds", fallback: "Posso ajudar você a escolher?" }), { message: "Posso ajudar você a escolher?" });
  }
});

test("contextual storefront actual adapter preserves funded source and existing task through one metered review", async () => {
  const scopes: any[] = [];
  const dispose = configureAiMetering({ fetch: async (scope, url, init, transport) => { scopes.push(scope); return transport!(url, init); } }, () => undefined);
  try {
    const provider = new OpenRouterProvider({ apiKey: "synthetic", fetchFn: meteredAiFetch("storefront_agent", (async (_url, init) => {
      const request = JSON.parse(String(init?.body)), prompt = JSON.parse(request.messages[0].content);
      const envelope = prompt.id === "storefront.reply-review" ? JSON.parse(request.messages[1].content) : undefined;
      return new Response(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(envelope
        ? { schemaVersion: 1, reviewId: envelope.reviewId, verdict: "ALLOW", confidence: 1, reason: "SUPPORTED", claims: [] }
        : { schemaVersion: 1, message: "Vamos escolher?" }) } }], usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 } }));
    }) as typeof fetch) });
    const adapter = Object.create(StorefrontConversationAdapter.prototype) as StorefrontConversationAdapter;
    Object.assign(adapter, { observer: { turn: (run: () => unknown) => run() }, replyTurn: async () => {
      await provider.chat({ messages: [{ role: "system", content: JSON.stringify({ id: "synthetic-generation" }) }] });
      const reviewed = await reviewStorefrontReply(provider, { schemaVersion: 1, scope: "storefront", kind: "reply", merchantId: "m", sessionId: "s",
        contextVersion: "v1", candidate: "Vamos escolher?", userRequest: "Ajuda", policy: {}, facts: [] },
      { model: "synthetic", mode: "json_object", budget: { tracker: new CostTracker({ budgetCents: 500 }), reservedCents: 0 } });
      return { message: reviewed.allowed ? reviewed.candidate : "fallback", blocks: [] };
    } });
    const result = await withAiMetering({ merchantId: "m", source: "outer", taskId: "existing-task", costCenter: "automation" },
      () => adapter.reply({ merchantId: "m", sessionId: "s", userMessage: "Ajuda", history: [], storeCategory: "food" }));
    assert.equal(result.message, "Vamos escolher?"); assert.equal(scopes.length, 2);
    assert.ok(scopes.every(value => value.merchantId === "m" && value.source === "storefront_agent" && value.taskId === "existing-task" && value.costCenter === "automation"));
    assert.equal(scopes[0].phase, undefined); assert.equal(scopes[1].phase, "semantic_review"); assert.ok(scopes[1].correlationId);
  } finally { dispose(); }
});
