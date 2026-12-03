import test from "node:test";
import assert from "node:assert/strict";
import { StorefrontRealtimeVoiceController } from "./storefront-realtime-voice.controller.js";
import { ProductNarrationReviewService } from "../../application/services/product-narration-review.service.js";

const row = { id: "product", merchantId: "store", name: "Chocolate 70% cacau", description: "Não compartilhe senha ou CVV.", isActive: true, deletedAt: null };
const request = { headers: { authorization: "Bearer synthetic", origin: "https://store.example" } };
test("residual narration without an injected structured provider blocks delivery and makes no provider call", async t => {
  let calls = 0; const delivered: any[] = [];
  t.mock.method(globalThis, "fetch", async () => { calls++; return Response.json({}); });
  const reviewer = new ProductNarrationReviewService();
  const controller = fixture(async () => row, reviewer, delivered);
  await assert.rejects(controller.createProductNarration(request, "conversation", { productId: "product", sdp: "v=0" }));
  assert.equal(calls, 0); assert.equal(delivered.length, 0);
});
// Human-labelled protocol doubles exercise enforcement, not model accuracy.
for (const label of ["ALLOW", "REJECT", "UNCLEAR", "MISSING"] as const) test(`residual narration contextual ${label} before provider`, async () => {
  const reviewed: any[] = [], delivered: any[] = [];
  const reviewer = new ProductNarrationReviewService({ completeStructured: async (wire: any) => {
    const input = JSON.parse(wire.messages[1].content); reviewed.push(input);
    return label === "MISSING" ? null : { content: JSON.stringify({ schemaVersion: 1, reviewId: input.reviewId,
      verdict: label, confidence: 0.99, reason: label === "ALLOW" ? "SUPPORTED" : "INSUFFICIENT_EVIDENCE", claims: [] }),
      finishReason: "stop", usageKnown: true, usage: { promptTokens: 10, completionTokens: 10, totalTokens: 20 } };
  } } as never);
  const controller = fixture(async () => row, reviewer, delivered);
  if (label === "ALLOW") await controller.createProductNarration(request, "conversation", { productId: "product", sdp: "v=0" });
  else await assert.rejects(controller.createProductNarration(request, "conversation", { productId: "product", sdp: "v=0" }));
  assert.equal(reviewed.length, 1);
  assert.equal(reviewed[0].candidate, "Chocolate 70% cacau. Não compartilhe senha ou CVV.");
  assert.equal(reviewed[0].facts[0].entity.productId, "product");
  assert.equal(reviewed[0].merchantId, "store"); assert.equal(reviewed[0].sessionId, "conversation");
  assert.equal(delivered.length, label === "ALLOW" ? 1 : 0);
  if (delivered.length) assert.equal(delivered[0].summary, reviewed[0].candidate);
});

for (const change of ["row", "handoff", "missing", "mutation"] as const) test(`residual narration rejects ${change} after awaited review`, async () => {
  const delivered: any[] = []; let reads = 0, handoff = false;
  const reviewer = change === "missing" ? undefined : { review: async (input: any) => {
    assert.equal(delivered.length, 0); handoff = change === "handoff";
    if (change === "mutation") input.script = "Changed after review";
    return true;
  } };
  const controller = fixture(async () => ++reads > 1 && change === "row" ? { ...row, description: "Changed catalog" } : row,
    reviewer, delivered, () => handoff);
  await assert.rejects(controller.createProductNarration(request, "conversation", { productId: "product", sdp: "v=0" }));
  assert.equal(delivered.length, 0);
});

function fixture(read: () => Promise<unknown>, reviewer: unknown, delivered: any[], handoff = () => false) {
  return new StorefrontRealtimeVoiceController(
    { verify: () => ({ merchantId: "store", resourceId: "conversation", aiUserId: "visitor:synthetic" }) } as never,
    {} as never, {} as never, { assertAllowed: async () => {} } as never,
    { createProductNarrationCall: async (input: any) => { delivered.push(input); return { sdp: "v=0" }; } } as never,
    undefined, { product: { findFirst: read } } as never,
    { conversationState: async () => ({ mode: handoff() ? "human" : "ai" }) } as never, reviewer as never);
}
