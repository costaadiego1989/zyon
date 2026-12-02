import test from "node:test";
import assert from "node:assert/strict";
import { createAllowedScopeAgent } from "./storefront-scope.fixture.js";
import { storefrontQuickReplies } from "../../domain/services/storefront-quick-replies.service.js";
import { MAX_SALES_DISCOVERY_ROUNDS } from "../../domain/services/sales-discovery.js";

// Explicit human labels exercise the delivery boundary, not model accuracy.
for (const [question, replies, verdict] of [
  ["Prefere cacau 70% ou ao leite? Pode escolher uma opção.", ["Cacau 70%", "Ao leite"], "ALLOW"],
  ["Não compartilhe senha ou CVV. Qual sabor prefere", ["Cacau", "Leite"], "ALLOW"],
  ["Qual sabor prefere?", ["Cacau", "Finalizar Compra"], "REJECT"],
  ["Primeiro? E depois?", ["O transporte fica por nossa conta"], "REJECT"],
] as const) test(`residual discovery reviews the complete visible payload ${verdict} ${question}`, async () => {
  const visible = { question, replies: [...replies] }, delivered: string[] = [];
  let writes = 0, generations = 0;
  const agent = createAllowedScopeAgent({ structuredRouting: true,
    provider: { chat: async () => {
      generations++;
      return { content: "", usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
        toolCalls: [{ id: "ask", name: "ask_product_preferences", args: visible }] };
    } } as never,
    toolHandlers: { addItemToCart: async () => { writes++; throw Error("no write grant"); },
      createCheckoutSession: async () => { writes++; throw Error("no checkout grant"); } } as never,
  }, { intent: "PRODUCT_SEARCH", requiresTool: true, needsProductDiscovery: true, shoppingPhase: "clarify" }, [verdict]);
  const result = await agent.run({ merchantId: "m", sessionId: "s", history: [],
    userMessage: "Pode me ajudar a escolher um chocolate?", callbacks: { onToken: token => { delivered.push(token); } } });
  assert.equal(generations, 1); assert.equal(writes, 0); assert.equal(agent.outputReviewRequests.length, 1);
  const review = JSON.parse(agent.outputReviewRequests[0]!.messages[1]!.content!);
  assert.deepEqual(JSON.parse(review.candidate), { message: question, replies: [...replies] });
  assert.equal(review.merchantId, "m"); assert.equal(review.sessionId, "s");
  assert.equal(review.policy.visibleDiscoveryPayload, true);
  assert.equal(review.policy.commercialAuthority, "backend_only");
  if (verdict === "ALLOW") {
    assert.deepEqual(result.discoveryQuestion, visible); assert.equal(result.message, question);
    assert.deepEqual(storefrontQuickReplies(null, null, undefined, undefined, undefined, undefined,
      { discoveryQuestion: result.discoveryQuestion, assistantMessage: result.message, hasBlocks: false }), [...replies]);
  } else {
    assert.equal(result.discoveryQuestion, undefined); assert.equal(result.safetyValidation.safe, false);
    assert.equal(result.message, "Posso ajudar com produtos, compras, pedidos e políticas desta loja.");
  }
  assert.deepEqual(delivered, [result.message]); assert.deepEqual(result.blocks, []);
});

test("residual discovery quick replies depend on structured state rather than punctuation", () => {
  const config = { stages: [{ stage: "welcome", replies: ["Finalizar Compra"] }], fallback: ["Ver Carrinho"] } as never;
  for (const assistantMessage of ["Qual sabor?", "Escolha um sabor", "Tudo bem."])
    assert.deepEqual(storefrontQuickReplies(null, config, undefined, undefined, "Preferência", undefined,
      { assistantMessage, hasBlocks: false }), []);
});

test("expanded discovery agent consumes native history and cannot approve a fourth interview round", async () => {
  for (const rounds of [1, MAX_SALES_DISCOVERY_ROUNDS]) {
    const visible = { question: "Informe sua preferência de sabor.", replies: ["Cacau", "Leite"] };
    const history: any[] = [{ role: "user", content: "Quero escolher um chocolate" }];
    for (let i = 0; i < rounds; i++) history.push({ role: "assistant", content: "Informe a preferência.", interactionKind: "sales_discovery" }, { role: "user", content: "Quero escolher" });
    let writes = 0;
    const agent = createAllowedScopeAgent({ structuredRouting: true,
      provider: { chat: async () => ({ content: "", usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
        toolCalls: [{ id: "ask", name: "ask_product_preferences", args: visible }] }) } as never,
      toolHandlers: { addItemToCart: async () => { writes++; throw Error("no write grant"); },
        createCheckoutSession: async () => { writes++; throw Error("no checkout grant"); } } as never,
    }, { intent: "PRODUCT_SEARCH", requiresTool: true, needsProductDiscovery: true, shoppingPhase: "clarify" }, ["ALLOW"]);
    const result = await agent.run({ merchantId: "m", sessionId: "s", history, userMessage: "Pode me ajudar a escolher um chocolate?" });
    assert.equal(writes, 0);
    if (rounds === 1) assert.deepEqual(result.discoveryQuestion, visible);
    else assert.equal(result.discoveryQuestion, undefined);
  }
});
