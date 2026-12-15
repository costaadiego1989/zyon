import "reflect-metadata";
import test from "node:test";
import assert from "node:assert/strict";
import { KnowledgeAdminController } from "./knowledge-admin.controller.js";
const quota = { limit: 20, remaining: 0, renewsAt: "2027-01-01T03:00:00Z" };
const request = {
  tenantPrincipal: { kind: "human", role: "owner", tenantId: "shop" },
};
function fixture() {
  const calls: unknown[] = [];
  const controller = new KnowledgeAdminController(
    { countBySource: async () => ({ product: 4, faq: 2 }) } as never,
    {} as never,
    {
      knowledgeChunk: {
        aggregate: async () => ({ _max: { updatedAt: null } }),
      },
      $queryRaw: async () => [
        { failed: 1, pending: 2, indexed: new Date("2026-12-01T00:00:00Z") },
      ],
    } as never,
    {} as never,
    {} as never,
    {} as never,
    {
      status: async () => quota,
      execute: async (...args: unknown[]) => {
        calls.push(args);
        return { quota, status: "exhausted" };
      },
    } as never
  );
  return { controller, calls };
}
test("RAG-01 RAG-04 status includes indexing and owner allowance", async () => {
  const { controller } = fixture();
  const data = await controller.getStatus(request);
  assert.equal(data.total, 6);
  assert.equal(data.failed, 1);
  assert.equal(data.pending, 2);
  assert.equal(data.lastIndexedAt, "2026-12-01T00:00:00.000Z");
  assert.deepEqual(data.quota, quota);
});
for (const [kind, role] of [
  ["service", "admin"],
  ["human", "staff"],
])
  test("RAG-04 no test quota for " + kind + role, async () => {
    const { controller, calls } = fixture();
    const actor = { tenantPrincipal: { kind, role, tenantId: "shop" } };
    assert.equal((await controller.getStatus(actor)).quota, null);
    assert.throws(() => controller.testQuestion(actor as never, {} as never));
    assert.equal(calls.length, 0);
  });
test("RAG-05 RAG-06 only authenticated shop controls reservation", async () => {
  const { controller, calls } = fixture();
  const body = { merchantId: "other", question: "teste", requestId: "id" };
  const response = await controller.testQuestion(request as never, body);
  assert.deepEqual(calls, [["shop", body]]);
  assert.equal(response.status, "exhausted");
  assert.deepEqual(response.quota, quota);
});
