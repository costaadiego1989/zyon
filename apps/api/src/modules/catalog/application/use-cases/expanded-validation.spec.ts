import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { GenerateProductSeoUseCase } from "./generate-product-seo.use-case.js";

const valid = { seoTitle: "Sabonete artesanal", metaDescription: "Conheça o sabonete artesanal.", slug: "sabonete-artesanal",
  ogTitle: "Sabonete artesanal", ogDescription: "Consulte os detalhes do sabonete.",
  keywords: ["sabonete", "artesanal", "banho", "produto", "catálogo"] };
const usage = { promptTokens: 2, completionTokens: 1, totalTokens: 3 };
function fixture(t: TestContext, content: string, patch: Record<string, unknown> = {}, verdict = "ALLOW") {
  const requests: any[] = [], read: unknown[] = [], billing: unknown[] = [];
  // Also fence the legacy raw transport during RED. No real model/network.
  t.mock.method(globalThis, "fetch", async (_url: unknown, init: any) => {
    requests.push(JSON.parse(init.body)); return Response.json({ choices: [{ finish_reason: "stop", message: { content } }],
      usage: { prompt_tokens: 2, completion_tokens: 1, total_tokens: 3 } });
  });
  const complete = async (request: any) => {
    requests.push(request);
    if (request.purpose === "semantic_review") {
      const context = JSON.parse(request.messages[1].content);
      return { content: JSON.stringify({ schemaVersion: 1, reviewId: context.reviewId, verdict, confidence: 1,
        reason: verdict === "ALLOW" ? "SUPPORTED" : "UNSUPPORTED_CLAIM", claims: [] }), finishReason: "stop", usageKnown: true, usage };
    }
    return { content, finishReason: "stop", usageKnown: true, usage, ...patch };
  };
  const repo = { findById: async (...args: unknown[]) => { read.push(args); return { id: "product", merchantId: "merchant", name: "Sabonete", description: "Sabonete artesanal." }; } };
  const service = new (GenerateProductSeoUseCase as any)(repo, { assertAllowed: async (...args: unknown[]) => billing.push(args) }, complete);
  return { service, requests, read, billing, repo };
}

test("expanded product-seo rejects full JSON violations without salvage coercion truncation or padding", async t => {
  for (const content of ["prefix " + JSON.stringify(valid) + " suffix", "```json\n" + JSON.stringify(valid) + "\n```",
    JSON.stringify({ ...valid, seoTitle: 5 }), JSON.stringify({ ...valid, metaDescription: { unsupported: true } }),
    JSON.stringify({ ...valid, extra: true }), JSON.stringify({ ...valid, keywords: ["uma"] }),
    JSON.stringify({ ...valid, keywords: [1, 2, 3, 4, 5] }), JSON.stringify({ ...valid, ogTitle: undefined }),
    JSON.stringify({ ...valid, seoTitle: "x".repeat(61) })]) {
    const f = fixture(t, content);
    await assert.rejects(f.service.execute({ merchantId: "merchant", productId: "product" }));
    assert.equal(f.requests.length, 1);
  }
});

test("expanded product-seo rejects invalid terminality before review and never retries generation", async t => {
  for (const patch of [{ finishReason: "length" }, { refusal: "refused" }, { usageKnown: false }]) {
    const f = fixture(t, JSON.stringify(valid), patch);
    await assert.rejects(f.service.execute({ merchantId: "merchant", productId: "product" }));
    assert.equal(f.requests.length, 1);
  }
});

test("expanded product-seo returns the exact reviewed draft bound to current scoped product facts", async t => {
  const f = fixture(t, JSON.stringify(valid));
  assert.deepEqual(await f.service.execute({ merchantId: "merchant", productId: "product" }), valid);
  assert.deepEqual(f.read, [["merchant", "product"]]); assert.equal(f.billing.length, 1); assert.equal(f.requests.length, 2);
  const context = JSON.parse(f.requests[1].messages[1].content);
  assert.equal(context.candidate, JSON.stringify(valid)); assert.equal(context.merchantId, "merchant");
  assert.equal(context.facts[0].entity.productId, "product"); assert.equal(context.facts[0].value.name, "Sabonete");
  assert.equal(context.policy.grantsPublishing, false); assert.equal(context.policy.reviewAllFields, true);
});

test("expanded product-seo rejected contextual review suppresses the draft without another provider", async t => {
  const f = fixture(t, JSON.stringify(valid), {}, "REJECT");
  await assert.rejects(f.service.execute({ merchantId: "merchant", productId: "product" })); assert.equal(f.requests.length, 2);
});

test("expanded product-seo foreign repository identity fails before any generation", async t => {
  const f = fixture(t, JSON.stringify(valid));
  f.repo.findById = async () => ({ id: "product", merchantId: "foreign", name: "PRIVATE", description: "PRIVATE" });
  await assert.rejects(f.service.execute({ merchantId: "merchant", productId: "product" }));
  assert.deepEqual(f.requests, []);
});
