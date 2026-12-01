import test from "node:test";
import assert from "node:assert/strict";
import { AssistantService } from "./assistant.service.js";

const candidate = "Chocolate 70% cacau. Não compartilhe senha ou CVV.";
const scope = { merchantId: "merchant", actorId: "actor", context: "meta_ads" };
const reference = { id: "doc:section", version: "1", title: "Published facts", url: "https://example.test/help" };

for (const label of ["ALLOW", "REJECT", "UNCLEAR", "MALFORMED", "MISSING"] as const) {
  test(`residual merchant contextual ${label} guards cited prose`, async () => {
    const f = fixture(label);
    const result = await f.service.respond(f.input);
    assert.equal(f.generated.length, 1); assert.equal(f.reviewed.length, label === "MISSING" ? 0 : 1);
    if (label === "ALLOW") { assert.equal(result.reply, candidate); assert.deepEqual(result.references, [reference]); }
    else { assert.notEqual(result.reply, candidate); assert.deepEqual(result.references, []); }
    assert.deepEqual(result.artifacts, []);
    if (f.reviewed.length) {
      assert.equal(f.reviewed[0].candidate, candidate);
      assert.equal(f.reviewed[0].merchantId, scope.merchantId);
      assert.equal(f.reviewed[0].sessionId, "thread");
      assert.ok(f.reviewed[0].facts.some((item: any) => item.value.content === "Produto publicado: chocolate 70% cacau."));
    }
  });
}
for (const change of ["campaign", "references", "permission"] as const) test(`residual merchant suppresses ${change} changed during review`, async () => {
  const f = fixture("ALLOW", change);
  const result = await f.service.respond(f.input).catch(() => ({ reply: "unavailable", references: [], artifacts: [] }));
  assert.notEqual(result.reply, candidate); assert.deepEqual(result.references, []);
  assert.equal(f.generated.length, 1); assert.equal(f.reviewed.length, 1);
});

function fixture(label: string, change?: string) {
  const generated: any[] = [], reviewed: any[] = [];
  let revoked = false, changedReferences = false;
  const thread = { id: "thread", ...scope, revision: 1, campaignProgress: null as unknown };
  const turn = { id: "turn", message: "Apresente o produto publicado", status: "running", ordinal: 1,
    leaseToken: "lease", leaseUntil: "2026-12-01T12:02:00Z", budgetAmountMicros: 1_000_000n };
  const repo = { atomic: async (_scope: any, _thread: string, work: any) => work({ thread, turn: async () => turn }), turns: async () => ({ turns: [], nextCursor: null }) };
  const context = { descriptor: { id: "meta-ads", label: "Anúncios" }, knowledgeScope: { context: "meta_ads", audience: "merchant" },
    authorizeInvocation: async () => { if (revoked) throw new Error("permission revoked"); }, tools: () => [] };
  const knowledge = { retrieve: async () => [{ reference, content: "Produto publicado: chocolate 70% cacau.", score: 1 }],
    validateReferences: async () => [{ ...reference, version: changedReferences ? "2" : "1" }] };
  const model = { complete: async (input: any) => { generated.push(input); return { reply: candidate, referenceIds: [reference.id], toolCalls: [],
    providerRequestId: "generation", costMicros: 10n }; },
    ...(label === "MISSING" ? {} : { review: async ({ request }: any) => {
      assert.equal(request.tools, undefined);
      const input = JSON.parse(request.messages[1].content); reviewed.push(input);
      if (change === "campaign") thread.campaignProgress = { campaignId: null, draft: { country: "BR" } };
      if (change === "references") changedReferences = true;
      if (change === "permission") revoked = true;
      return { content: label === "MALFORMED" ? "not-json" : JSON.stringify({ schemaVersion: 1, reviewId: input.reviewId,
        verdict: label, confidence: 0.99, reason: label === "ALLOW" ? "SUPPORTED" : "INSUFFICIENT_EVIDENCE", claims: [] }),
        finishReason: "stop", usageKnown: true, usage: { promptTokens: 10, completionTokens: 10, totalTokens: 20 } };
    } }) };
  return { service: new AssistantService({ repo, context, knowledge, model, clock: () => new Date("2026-12-01T12:00:00Z") } as never),
    input: { scope, threadId: "thread", turnId: "turn", leaseToken: "lease" }, generated, reviewed };
}
