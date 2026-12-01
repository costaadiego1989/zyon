import test from "node:test";
import assert from "node:assert/strict";
import { ZyonSalesLlmAdapter } from "../../infrastructure/knowledge/zyon-sales-llm.adapter.js";
import { ZyonSalesAgentService } from "./zyon-sales-agent.service.js";
import { labelledSalesTransport, salesConfig, salesRequest, salesFact, salesOffer } from "../../__tests__/reviewed-sales.fixture.js";

for (const verdict of ["ALLOW", "REJECT"] as const) {
  test(`residual prospecting reviewed ${verdict} canonical answer reaches preparation only after contextual review`, async () => {
    const calls: any[] = [], prepared: any[] = [], handed: any[] = [];
    const llm = new ZyonSalesLlmAdapter(salesConfig, { reserve: async () => {}, settle: async () => {} }, labelledSalesTransport(calls, verdict));
    const service = new ZyonSalesAgentService({ salesContext: async () => ({ text: salesRequest.input, prepared: null }), handoff: async (...value) => { handed.push(value); } },
      { prepareAi: async (...value: any[]) => { prepared.push(value); return { id: "prepared" }; } } as never,
      { queryPublishedKnowledge: async () => [salesFact] }, { current: async () => salesOffer, allowedUrl: value => value === salesOffer.canonicalUrl }, llm, { maximumCostCents: 8, timeoutMs: 1000 });
    const result = await service.respond({ conversationId: "conversation", messageId: "inbound", expectedEpoch: 0, planKey: "growth", query: { operation: "explain_feature", params: { feature: "Chat" } } });
    assert.equal(calls.length, 2); assert.equal(prepared.length, verdict === "ALLOW" ? 1 : 0); assert.equal(handed.length, verdict === "ALLOW" ? 0 : 1);
    assert.equal(result.messageId, verdict === "ALLOW" ? "prepared" : null);
    if (verdict === "ALLOW") assert.equal(prepared[0][1].content, salesFact.value);
  });
}

test("residual prospecting receipt rejects candidate and epoch alteration without another model call", async () => {
  const calls: any[] = [], llm = new ZyonSalesLlmAdapter(salesConfig, { reserve: async () => {}, settle: async () => {} }, labelledSalesTransport(calls));
  const result = await llm.respond(salesRequest); assert.equal(await llm.review(salesRequest, result), true);
  assert.equal(await llm.review({ ...salesRequest, controlEpoch: 1 }, result), false);
  result.answer = "Seu pagamento foi confirmado."; assert.equal(await llm.review(salesRequest, result), false); assert.equal(calls.length, 2);
});
