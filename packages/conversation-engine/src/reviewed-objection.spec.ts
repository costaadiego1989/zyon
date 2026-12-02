import assert from "node:assert/strict";
import test from "node:test";
import * as engine from "./index.js";
import type { SemanticReviewInput, BuyerObjection } from "@zyon/contracts";

const context = (): SemanticReviewInput => ({ schemaVersion: 1, scope: "checkout", kind: "reply", merchantId: "m", sessionId: "s",
  contextVersion: "current", candidate: "Confira seu pedido.", userRequest: "O preço está bom; quero entender o prazo.",
  policy: { assessBuyerObjection: true }, facts: [] });
function assessment(binding: unknown): BuyerObjection {
  assert.equal(typeof (engine as any).getReviewedBuyerObjection, "function");
  return (engine as any).getReviewedBuyerObjection(binding);
}
const inactiveHandlers: engine.ToolHandlers = {
  searchCatalog: async () => [], checkShipping: async () => ({ zip: "01310100", options: [] }),
  checkInventory: async () => ({ sku: "sku", inStock: false, qty: 0 }),
  getBuyerHistory: async () => ({ purchases: 0, lifetimeValue: 0 }),
  applyDiscount: async () => ({ approved: false, discount_percent: 0 }),
};

test("OBC-01 synchronous entry and deterministic fallback never guess from buyer prose", () => {
  for (const userMessage of ["Frete, preço, garantia, cartão e Pix.", "Não é o preço; meu pagamento falhou.",
    'O anúncio dizia "frete grátis".', "Está caro", "É seguro?", "Oi"]) {
    assert.equal(engine.classifyObjection(userMessage), "unknown");
    assert.equal(engine.generateDeterministicReply({ userMessage, brandVoice: "consultative" }).objection, "unknown");
  }
});

test("OBC-03 assessment uses an exact live receipt and cannot be forged or changed", async () => {
  const raw = context();
  const binding = await engine.prepareGeneratedTextReview(raw, async () => ({ allowed: true, reviewId: "human-label", buyerObjection: "trust" }));
  assert.ok(binding); assert.equal(assessment(binding), "trust");
  assert.equal(assessment({ ...binding, buyerObjection: "price" }), "trust");
  assert.equal(assessment(JSON.parse(JSON.stringify(binding))), "unknown");
  assert.equal(assessment({ input: binding.input, receipt: {} }), "unknown");
  assert.equal(assessment(undefined), "unknown");
  for (const key of ["candidate", "userRequest", "merchantId", "sessionId", "contextVersion"] as const) {
    const changed: engine.GeneratedTextReviewBinding = { ...binding, input: { ...binding.input, [key]: "different" } };
    assert.equal(assessment(changed), "unknown", key);
  }
  assert.equal(assessment({ ...binding, input: { ...binding.input, policy: {} } }), "unknown");
  assert.equal(assessment({ ...binding, input: { ...binding.input, facts: [{ id: "new", source: "native", merchantId: "m", sessionId: "s", entity: {}, value: 1 }] } }), "unknown");
});

test("OBC-03 only requested checkout reply assessments can enter the receipt", async () => {
  for (const patch of [{ policy: {} }, { scope: "support" }, { kind: "prompt" }]) {
    const binding = await engine.prepareGeneratedTextReview({ ...context(), ...patch }, async () => ({ allowed: true, reviewId: "human-label", buyerObjection: "price" }));
    assert.ok(binding); assert.equal(assessment(binding), "unknown");
  }
  const rejected = await engine.prepareGeneratedTextReview(context(), async () => ({ allowed: false, reviewId: "human-label", buyerObjection: "price" }));
  assert.equal(rejected, undefined); assert.equal(assessment(rejected), "unknown");
});

test("OBC-03 generated reply carries the human-labelled category through the bound review", async () => {
  for (const buyerObjection of ["shipping_cost", "price", "trust", "payment", "unknown"] as const) {
    let calls = 0, reviews = 0;
    const { candidate: _candidate, ...reviewContext } = context();
    const result = await engine.generateSalesReply({ provider: "openai_chat", apiKey: "synthetic", brandVoice: "consultative",
      userMessage: "Não é a entrega; o valor não cabe no orçamento.", stage: "payment", fetchFn: async () => {
        calls++; return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ schemaVersion: 1, message: "Confira seu pedido." }) } }],
          usage: { prompt_tokens: 3, completion_tokens: 3, total_tokens: 6 } });
      }, review: { context: reviewContext, complete: async input => {
        reviews++; assert.equal(input.userRequest, "Não é a entrega; o valor não cabe no orçamento.");
        assert.equal(input.policy.assessBuyerObjection, true); return { allowed: true, reviewId: "human-label", buyerObjection };
      } } });
    assert.equal(result.objection, buyerObjection); assert.equal(result.message, "Confira seu pedido.");
    assert.equal(calls, 1); assert.equal(reviews, 1);
  }
});

test("OBC-04 SDK state follows only admitted structured metadata without action grants", async () => {
  for (const buyerObjection of ["shipping_cost", "price", "trust", "payment", "unknown"] as const) {
    let calls = 0, reviews = 0, effects = 0;
    const agent = new engine.LangGraphChatAgent({ tools: [], toolHandlers: { ...inactiveHandlers, applyDiscount: async () => { effects++; return { approved: false, discount_percent: 0 }; } },
      provider: { chat: async () => { calls++; return { content: "Confira seu pedido.", usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 } }; } } as any,
      safety: { isSafe: async candidate => { reviews++; assert.equal(candidate, "Confira seu pedido."); return { safe: true, buyerObjection }; } },
    });
    const result = await agent.run({ merchantId: "m", sessionId: "s", userMessage: "Frete, preço, garantia e cartão estão no histórico.", history: [] });
    assert.equal(result.objection, buyerObjection); assert.equal(result.state, buyerObjection === "unknown" ? "greeting" : "objection_handling");
    assert.equal(result.message, "Confira seu pedido."); assert.equal(calls, 1); assert.equal(reviews, 1); assert.equal(effects, 0);
  }
});

test("OBC-04 failed or malformed SDK assessment retains unknown", async () => {
  for (const mode of ["rejected", "throw", "invalid", "absent"]) {
    const agent = new engine.LangGraphChatAgent({ tools: [], toolHandlers: inactiveHandlers,
      provider: { chat: async () => ({ content: "Confira seu pedido.", usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 } }) } as any,
      safety: { isSafe: async () => {
        if (mode === "throw") throw Error("review_failed");
        return { safe: mode !== "rejected", buyerObjection: mode === "invalid" ? "constructor" : mode === "absent" ? undefined : "price" } as any;
      } },
    });
    const result = await agent.run({ merchantId: "m", sessionId: "s", userMessage: "Frete caro", history: [] });
    assert.equal(result.objection, "unknown"); assert.equal(result.state, "greeting");
  }
});
