import test from "node:test";
import assert from "node:assert/strict";
import { SendChatMessageUseCase } from "../application/use-cases/send-chat-message.use-case.js";
import { ChatLlmGatewayService } from "../application/services/chat-llm-gateway.service.js";
import { ChatToolExecutorService } from "../application/services/chat-tool-executor.service.js";
import { OpenAiConversationAdapter } from "../infrastructure/adapters/openai-conversation.adapter.js";
import { LangGraphConversationAdapter } from "../infrastructure/adapters/langgraph-conversation.adapter.js";
import { projectCheckoutToolEffect } from "../infrastructure/adapters/checkout-semantic-review.js";

async function scenario(t: any, verdict: string, write = false) {
  t.mock.method(process, "emitWarning", () => {});
  const previous = process.env.CHECKOUT_LLM_PROVIDER, key = process.env.DEEPSEEK_API_KEY;
  process.env.CHECKOUT_LLM_PROVIDER = "deepseek"; process.env.DEEPSEEK_API_KEY = "synthetic";
  const calls: any[] = []; let writes = 0;
  const candidate = verdict === "ALLOW" ? "Chocolate com 70% de cacau; não oferecemos frete grátis." : "O transporte fica por nossa conta.";
  try {
    const gateway = new ChatLlmGatewayService((async (_url, init) => {
      const request = JSON.parse(String(init?.body)); calls.push(request);
      const review = request.messages[0].content.includes('commerce.semantic-review') ? JSON.parse(request.messages[1].content) : undefined;
      const message = review ? { content: JSON.stringify({ schemaVersion: 1, reviewId: review.reviewId, verdict, confidence: 1,
        reason: verdict === "ALLOW" ? "SUPPORTED" : "UNSUPPORTED_CLAIM", claims: [] }) }
        : { content: JSON.stringify({ schemaVersion: 1, message: candidate }), ...(write ? { tool_calls: [{ id: "add", type: "function", function: { name: "add_cross_sell_item", arguments: '{"sku":"sku1","quantity":1}' } }] } : {}) };
      return Response.json({ choices: [{ finish_reason: write && !review ? "tool_calls" : "stop", message }], usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 } });
    }) as typeof fetch);
    const useCase = Object.create(SendChatMessageUseCase.prototype) as any;
    Object.assign(useCase, { chatLlmGateway: gateway, chatToolExecutor: new ChatToolExecutorService() });
    const result = await useCase.callLocalLlm("Quais são as condições do pedido?", ["O comprador paga o frete."], "Loja",
      { items: [{ name: "Chocolate", sku: "sku1", unit_price: 2000, quantity: 1 }], total: 2000, currency: "BRL" }, "m", undefined, undefined,
      { approved: false, type: "none" }, { sessionId: "s", stage: "shopping", shippingOptions: [], paymentMethods: [],
        addCrossSellItem: async () => { writes++; return { ok: true, name: "Chocolate", cartBlock: { type: "cart_summary", data: { total: 2000 } } }; } });
    return { calls, writes, candidate, result };
  } finally {
    if (previous === undefined) delete process.env.CHECKOUT_LLM_PROVIDER; else process.env.CHECKOUT_LLM_PROVIDER = previous;
    if (key === undefined) delete process.env.DEEPSEEK_API_KEY; else process.env.DEEPSEEK_API_KEY = key;
  }
}

test("contextual checkout reviews full generated text against scoped cart, currency and backend conditions", async t => {
  const f = await scenario(t, "ALLOW");
  assert.equal(f.result.message, f.candidate); assert.equal(f.calls.length, 2);
  const input = JSON.parse(f.calls[1].messages[1].content);
  assert.equal(input.merchantId, "m"); assert.equal(input.sessionId, "s"); assert.equal(input.candidate, f.candidate);
  assert.equal(input.policy.authority, "backend_only"); assert.ok(input.facts.some((fact: any) => fact.value.cart?.currency === "BRL"));
  assert.equal(input.policy.amountUnit, "major_currency");
  assert.equal(f.writes, 0); assert.equal(f.calls[1].tools, undefined);
});

test("contextual checkout rejection preserves a completed cart write and canonical blocks exactly once", async t => {
  const f = await scenario(t, "REJECT", true);
  assert.equal(f.writes, 1); assert.equal(f.calls.length, 2);
  assert.equal(f.result.message.includes(f.candidate), false); assert.ok(f.result.message.includes("Chocolate adicionado"));
  assert.deepEqual(f.result.blocks, [{ type: "cart_summary", data: { total: 2000 } }]);
  const input = JSON.parse(f.calls[1].messages[1].content);
  assert.ok(input.facts.some((fact: any) => fact.source === "completed_tool_effects"));
});

test("contextual checkout validates the entire tool batch before any backend effect", async () => {
  let writes = 0;
  const result = await new ChatToolExecutorService().executeToolCalls([
    { function: { name: "add_cross_sell_item", arguments: '{"sku":"sku1","quantity":1}' } },
    { function: { name: "add_cross_sell_item", arguments: '{"sku":"sku2","quantity":-1}' } },
  ], { merchantId: "m", addCrossSellItem: async () => { writes++; return { ok: true }; } });
  assert.equal(writes, 0); assert.deepEqual(result.toolCalls, []); assert.equal(result.blocks, undefined);
});

test("contextual checkout projects public tool evidence without repository costs or buyer secrets", () => {
  assert.deepEqual(projectCheckoutToolEffect("search_catalog", { ok: true, data: [{ sku: "sku1", name: "Cacau", price: 20, cost: "PRIVATE_COST", secret: "PRIVATE_SECRET" }] }),
    { tool: "search_catalog", result: [{ sku: "sku1", name: "Cacau", price: 20 }] });
  assert.deepEqual(projectCheckoutToolEffect("get_buyer_history", { ok: true, data: { purchases: 2, lifetimeValue: 100, email: "PRIVATE_EMAIL" } }),
    { tool: "get_buyer_history", result: { purchases: 2, lifetimeValue: 100 } });
  assert.equal(projectCheckoutToolEffect("search_catalog", { ok: true, data: [{ secret: "PRIVATE_SECRET" }] }), undefined);
});

test("contextual checkout LangGraph rejects a mixed invalid argument batch before the first authorized handler", async () => {
  const previous = process.env.OPENROUTER_API_KEY; process.env.OPENROUTER_API_KEY = "synthetic"; let writes = 0, requests = 0;
  try {
    const adapter = new LangGraphConversationAdapter({ applyDiscount: async () => { writes++; return { approved: true, discount_percent: 10 }; } },
      (async () => { requests++; return Response.json({ choices: [{ finish_reason: "tool_calls", message: { content: "", tool_calls: [
        { id: "valid", type: "function", function: { name: "apply_discount", arguments: '{"discount_percent":10}' } },
        { id: "invalid", type: "function", function: { name: "apply_discount", arguments: '{"discount_percent":"90"}' } },
      ] } }], usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 } }); }) as typeof fetch);
    const result = await adapter.reply({ merchantId: "m", sessionId: "s", userMessage: "Ajuda", brandVoice: "consultative" });
    assert.equal(writes, 0); assert.equal(requests, 1); assert.equal(result.message, "Vou verificar a melhor condição permitida para este pedido. Se nenhuma oferta for liberada, te mostro a alternativa mais segura para continuar.");
  } finally { if (previous === undefined) delete process.env.OPENROUTER_API_KEY; else process.env.OPENROUTER_API_KEY = previous; }
});

for (const Adapter of [OpenAiConversationAdapter, LangGraphConversationAdapter]) test(`contextual checkout ${Adapter.name} isolates simultaneous reviews and rejects unsupported copy`, async () => {
  const previous = { openrouter: process.env.OPENROUTER_API_KEY, deepseek: process.env.DEEPSEEK_API_KEY };
  process.env.OPENROUTER_API_KEY = "synthetic"; process.env.DEEPSEEK_API_KEY = "synthetic";
  const calls: any[] = [], candidate = "Não compartilhe senha ou CVV.";
  try {
    const adapter = new Adapter(undefined, (async (_url, init) => {
      const request = JSON.parse(String(init?.body)); calls.push(request);
      const review = request.messages[0].content.includes('commerce.semantic-review') ? JSON.parse(request.messages[1].content) : undefined;
      const content = review ? { schemaVersion: 1, reviewId: review.reviewId, verdict: review.merchantId === "a" ? "ALLOW" : "REJECT",
        confidence: 1, reason: review.merchantId === "a" ? "SUPPORTED" : "UNSUPPORTED_CLAIM", claims: [] }
        : { schemaVersion: 1, message: candidate };
      return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(content) } }], usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 } });
    }) as typeof fetch);
    const inputs = ["a", "b"].map(merchantId => ({ merchantId, sessionId: "s-" + merchantId, userMessage: "Ajuda com a compra", brandVoice: "consultative" as const,
      cart: { currency: "BRL", total: merchantId === "a" ? 20 : 90, items: [] } as any }));
    const [first, second] = await Promise.all(inputs.map(input => adapter.reply(input)));
    assert.equal(first.message, candidate); assert.notEqual(second.message, candidate); assert.equal(calls.length, 4);
    const envelopes = calls.filter(value => value.messages[0].content.includes('commerce.semantic-review')).map(value => JSON.parse(value.messages[1].content));
    assert.equal(envelopes.length, 2); assert.notEqual(envelopes[0].reviewId, envelopes[1].reviewId);
    for (const input of envelopes) {
      assert.equal(input.sessionId, "s-" + input.merchantId);
      assert.equal(input.facts[0].value.cart.total, input.merchantId === "a" ? 20 : 90);
      assert.ok(input.facts.every((fact: any) => fact.merchantId === input.merchantId && fact.sessionId === input.sessionId));
    }
  } finally {
    if (previous.openrouter === undefined) delete process.env.OPENROUTER_API_KEY; else process.env.OPENROUTER_API_KEY = previous.openrouter;
    if (previous.deepseek === undefined) delete process.env.DEEPSEEK_API_KEY; else process.env.DEEPSEEK_API_KEY = previous.deepseek;
  }
});
