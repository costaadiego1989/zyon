import test from "node:test";
import assert from "node:assert/strict";
import { classifyIntent, getModelForIntent } from "./intent-classifier.js";
import { createAllowedScopeAgent } from "../agents/storefront-scope.fixture.js";

test("expanded routing: the legacy compatibility helper declines semantic guesses", () => {
  for (const text of ["Oi, quero devolver o pedido", "Não quero desconto; quero rastrear o pedido", "Olá", "Reembolso", "Quero comprar", "???"]) {
    assert.deepEqual(classifyIntent(text), { intent: "COMPLEX_QUESTION", confidence: 0, matchedKeywords: [] });
  }
});

test("expanded routing: both modes use the already validated contextual intent", async () => {
  const cases = [
    { userMessage: "Oi, quero devolver o pedido", domain: "STORE_SUPPORT", intent: "RETURN_REQUEST" },
    { userMessage: "Não quero desconto; quero rastrear o pedido", domain: "STORE_SUPPORT", intent: "ORDER_STATUS" },
  ] as const;
  for (const structuredRouting of [false, true]) for (const scenario of cases) {
    const requests: any[] = [];
    const agent = createAllowedScopeAgent({ structuredRouting, fastModel: "fast-fixture", strongModel: "strong-fixture",
      provider: { chat: async (request: any) => { requests.push(request); return {
        content: JSON.stringify({ schemaVersion: 1, message: "Posso conferir as informações disponíveis para orientar você." }),
        usage: { promptTokens: 10, completionTokens: 10, totalTokens: 20 },
      }; } } as never, toolHandlers: {
        addItemToCart: async () => assert.fail("routing cannot mutate a cart"),
        applyCoupon: async () => assert.fail("routing cannot grant a discount"),
        createCheckoutSession: async () => assert.fail("routing cannot start checkout"),
      } as never,
    }, { domain: scenario.domain, intent: scenario.intent, requiresTool: true, needsProductDiscovery: false });
    const output = await agent.run({ merchantId: "owned", sessionId: "owned-session", history: [], userMessage: scenario.userMessage });
    assert.equal(output.routing.intent, scenario.intent);
    assert.equal(output.routing.modelTier, getModelForIntent(scenario.intent));
    assert.equal(output.routing.source, "structured");
    assert.deepEqual(output.toolsUsed, structuredRouting && scenario.intent === "RETURN_REQUEST" ? ["get_faq", "get_store_policies"] : []);
    assert.ok(requests.length > 0 && requests.length <= 2, "reuse preflight without another classification or unbounded retries");
  }
});
