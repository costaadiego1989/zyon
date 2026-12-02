import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { StoreBuilderCatalogController } from "../../modules/catalog/presentation/http/catalog.controller.js";
import { MerchantController } from "../../modules/merchant/presentation/merchant.controller.js";
import { AuthGuard } from "../../modules/auth/presentation/auth.guard.js";
import { MerchantOwnershipGuard } from "../../modules/auth/presentation/merchant-ownership.guard.js";
import { RequirePlanGuard } from "../guards/require-plan.guard.js";

const fetch = globalThis.fetch;
beforeEach(() => { globalThis.fetch = async () => { throw Error("unexpected_draft_transport"); }; });
afterEach(() => { globalThis.fetch = fetch; });
const wire = (value: unknown) => ({ content: JSON.stringify(value), finishReason: "stop", usageKnown: true,
  usage: { promptTokens: 10, completionTokens: 10, totalTokens: 20 } });

function fixture(kind: "description" | "policy", options: { patch?: Record<string, unknown>; reject?: boolean; merchant?: string | null } = {}) {
  const requests: any[] = [], reads: any[] = [];
  const draft = kind === "description" ? { description: "Descrição para revisão do lojista." } : { policy: "Rascunho para revisão do lojista antes da publicação." };
  const context = { prisma: { merchant: {
    findUnique: async (query: any) => { reads.push(query); return options.merchant === null ? null : { id: options.merchant ?? "owned", name: "Canonical Store" }; },
    update: async () => assert.fail("draft cannot publish"), create: async () => assert.fail("draft cannot create data"),
  } }, complete: async (request: any) => {
    requests.push(request);
    if (request.purpose !== "semantic_review") return { ...wire(draft), ...options.patch };
    const review = JSON.parse(request.messages[1].content);
    assert.equal(review.merchantId, "owned");
    assert.equal(review.policy.draftOnly, true);
    assert.equal(review.policy.grantsPublishing, false);
    assert.ok(typeof review.policy.taskRequirements === "string" && review.policy.taskRequirements.length > 0);
    assert.deepEqual(JSON.parse(review.candidate), draft);
    assert.ok(review.facts.some((fact: any) => fact.merchantId === "owned" && fact.sessionId === review.sessionId && fact.value.name === "Canonical Store"));
    // Review composes the shared deadline with its own shorter timeout.
    assert.ok(request.signal instanceof AbortSignal);
    assert.equal(request.signal.aborted, false);
    assert.equal(requests[0].signal.aborted, false);
    return wire({ schemaVersion: 1, reviewId: review.reviewId, verdict: options.reject ? "REJECT" : "ALLOW",
      confidence: 1, reason: options.reject ? "UNSUPPORTED_CLAIM" : "SUPPORTED", claims: [] });
  } };
  const invoke = (body: any = kind === "description" ? { name: "Produto novo", notes: "Dados propostos para revisão" } : { type: "shipping", company: { storeName: "Loja proposta" } }) =>
    kind === "description" ? StoreBuilderCatalogController.prototype.generateDescription.call(context as never, "owned", body)
      : MerchantController.prototype.generatePolicy.call(context as never, "owned", body);
  return { draft, requests, reads, invoke };
}

for (const kind of ["description", "policy"] as const) {
  test(`expanded admin-draft: ${kind} returns only the complete reviewed DTO without publication`, async () => {
    const subject = fixture(kind);
    assert.deepEqual(await subject.invoke(), subject.draft);
    assert.equal(subject.requests.length, 2);
    assert.deepEqual(subject.reads, [{ where: { id: "owned" }, select: { id: true, name: true } }]);
    const input = JSON.parse(subject.requests[0].messages[1].content);
    assert.ok(input.userRequest);
    assert.equal(input.quotedFacts[0].merchantId, "owned");
  });

  test(`expanded admin-draft: ${kind} rejects incomplete/refused/unmetered/invalid output without retry`, async () => {
    for (const patch of [{ finishReason: "length" }, { refusal: "no" }, { usageKnown: false }, { content: "unstructured text" },
      { content: JSON.stringify({ [kind]: 123 }) }, { content: JSON.stringify({ [kind]: "Texto", publish: true }) }]) {
      const subject = fixture(kind, { patch });
      await assert.rejects(subject.invoke());
      assert.equal(subject.requests.length, 1);
    }
    const rejected = fixture(kind, { reject: true });
    await assert.rejects(rejected.invoke());
    assert.equal(rejected.requests.length, 2);
  });

  test(`expanded admin-draft: ${kind} rejects unknown or mismatched merchant before provider dispatch`, async () => {
    for (const merchant of [null, "other-merchant"]) {
      const subject = fixture(kind, { merchant });
      await assert.rejects(subject.invoke(), /merchant_not_found/);
      assert.equal(subject.requests.length, 0);
      assert.equal(subject.reads.length, 1);
    }
    const bad = fixture(kind);
    await assert.rejects(bad.invoke(kind === "description" ? { name: 123 } : { type: "invented" }));
    assert.equal(bad.requests.length, 0);
    assert.equal(bad.reads.length, 0);
  });
}

test("expanded admin-draft: existing controller authentication, ownership and plan guards remain", () => {
  const catalog = Reflect.getMetadata("__guards__", StoreBuilderCatalogController);
  assert.deepEqual(catalog, [AuthGuard, MerchantOwnershipGuard, RequirePlanGuard]);
  assert.deepEqual(Reflect.getMetadata("__guards__", MerchantController), [AuthGuard]);
});
