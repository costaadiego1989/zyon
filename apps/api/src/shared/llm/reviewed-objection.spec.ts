import assert from "node:assert/strict";
import test from "node:test";
import type { SemanticReviewInput } from "@zyon/contracts";
import { reviewGeneratedText, type StructuredCompletion } from "./semantic-review.js";

const input = (): SemanticReviewInput => ({ schemaVersion: 1, scope: "checkout", kind: "reply", merchantId: "m", sessionId: "s",
  contextVersion: "current", candidate: "Confira os dados atuais do pedido.", userRequest: "Não é o preço; preciso entender a verificação.",
  policy: { authority: "backend_only", assessBuyerObjection: true },
  facts: [{ id: "checkout", source: "native_checkout", merchantId: "m", sessionId: "s", entity: {}, value: { stage: "payment" } }] });
function labelledComplete(changes: Record<string, unknown> = {}, wire: Record<string, unknown> = {}, observe?: (request: any) => void): StructuredCompletion {
  return async request => {
    observe?.(request);
    const context = JSON.parse(request.messages[1].content!);
    return { content: JSON.stringify({ schemaVersion: 1, reviewId: context.reviewId, verdict: "ALLOW", confidence: 1,
      reason: "SUPPORTED", claims: [], buyerObjectionAssessment: { category: "payment", confidence: 1 }, ...changes }),
      finishReason: "stop", usageKnown: true, usage: { promptTokens: 4, completionTokens: 4, totalTokens: 8 }, ...wire } as any;
  };
}

test("OBC-02 every human-labelled category uses the current contextual review exactly once", async () => {
  for (const category of ["shipping_cost", "price", "trust", "payment", "unknown"]) {
    const raw = input(), before = structuredClone(raw); let calls = 0;
    const result = await reviewGeneratedText(labelledComplete({ buyerObjectionAssessment: { category, confidence: 0.9 } }, {}, request => {
      calls++; assert.equal(request.purpose, "semantic_review"); assert.equal(request.maxTokens, 600);
      const context = JSON.parse(request.messages[1].content!);
      assert.equal(context.userRequest, raw.userRequest); assert.equal(context.candidate, raw.candidate);
      assert.equal(context.policy.assessBuyerObjection, true); assert.deepEqual(context.facts, raw.facts);
    }), raw);
    assert.equal(result.allowed, true); assert.equal((result as any).buyerObjection, category);
    assert.equal(result.candidate, raw.candidate); assert.deepEqual(raw, before); assert.equal(calls, 1);
  }
});

test("OBC-02 absent or uncertain assessment stays unknown without discarding admitted text", async () => {
  for (const assessment of [undefined, { category: "price", confidence: 0.89 }, { category: "unknown", confidence: 1 }]) {
    let calls = 0; const raw = input();
    const result = await reviewGeneratedText(labelledComplete({ buyerObjectionAssessment: assessment }, {}, () => { calls++; }), raw);
    assert.equal(result.allowed, true); assert.equal(result.candidate, raw.candidate);
    assert.equal((result as any).buyerObjection, "unknown"); assert.equal(calls, 1);
  }
});

test("OBC-02 assessment requires explicit checkout reply opt-in", async () => {
  for (const patch of [{ scope: "support" }, { kind: "prompt" }, { policy: {} }, { policy: { assessBuyerObjection: "true" } }]) {
    const raw = { ...input(), ...patch } as SemanticReviewInput;
    const result = await reviewGeneratedText(labelledComplete(), raw);
    assert.equal(result.allowed, true); assert.equal((result as any).buyerObjection, undefined);
  }
});

test("OBC-02 malformed assessment never becomes a partial semantic approval", async () => {
  for (const assessment of [{ category: "constructor", confidence: 1 }, { category: "price", confidence: "1" },
    { category: "price", confidence: 1.01 }, { category: "price", confidence: 1, applyDiscount: true }]) {
    let calls = 0;
    const result = await reviewGeneratedText(labelledComplete({ buyerObjectionAssessment: assessment }, {}, () => { calls++; }), input());
    assert.equal(result.allowed, false); assert.equal(result.candidate, undefined);
    assert.equal((result as any).buyerObjection, undefined); assert.equal(calls, 1);
  }
});

test("OBC-02 blocked, incomplete, unmetered and changed reviews expose no category", async () => {
  for (const [changes, wire] of [
    [{ verdict: "REJECT", reason: "UNSUPPORTED_CLAIM" }, {}], [{ verdict: "UNCLEAR" }, {}], [{ confidence: 0.89 }, {}],
    [{}, { finishReason: "length" }], [{}, { usageKnown: false }], [{}, { refusal: "No" }],
  ] as Array<[Record<string, unknown>, Record<string, unknown>]>) {
    const result = await reviewGeneratedText(labelledComplete(changes, wire), input());
    assert.equal(result.allowed, false); assert.equal(result.candidate, undefined); assert.equal((result as any).buyerObjection, undefined);
  }
  const raw = input();
  const result = await reviewGeneratedText(labelledComplete({}, {}, () => { raw.userRequest = "different request"; }), raw);
  assert.equal(result.allowed, false); assert.equal(result.reason, "context_changed");
  assert.equal((result as any).buyerObjection, undefined);
});
