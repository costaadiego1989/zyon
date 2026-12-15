import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { PrismaTestQuotaRepository } from "./prisma-test-quota.repository.js";
function fixture(t: TestContext) {
  const url = process.env.DASHBOARD_TEST_DATABASE_URL;
  if (
    !url ||
    new URL(url).hostname !== "127.0.0.1" ||
    new URL(url).pathname !== "/dashboard_test"
  )
    throw Error("local_postgres_required");
  const db = new PrismaClient({
    datasources: { db: { url: url + "?connection_limit=4" } },
  });
  const store = randomUUID();
  let now = new Date("2027-01-01T02:59:59Z");
  const repo = new PrismaTestQuotaRepository(db, () => now);
  t.after(async () => {
    try {
      await db.$executeRaw`DELETE FROM knowledge_test_questions WHERE merchant_id=${store}`;
    } finally {
      await db.$disconnect();
    }
  });
  return {
    repo,
    store,
    next: () => {
      now = new Date("2027-01-01T03:00:00Z");
    },
  };
}
test("RAG-05 no 21st concurrent admission", async (t) => {
  const { repo, store } = fixture(t);
  const results = await Promise.all(
    Array.from({ length: 25 }, () => repo.reserve(store, randomUUID()))
  );
  assert.equal(results.filter((r) => r.status === "reserved").length, 20);
  assert.equal(results.filter((r) => r.status === "exhausted").length, 5);
  assert.equal((await repo.status(store)).remaining, 0);
  assert.equal((await repo.status(randomUUID())).remaining, 20);
});
test("RAG-06 same key admitted once and unknown submission retained", async (t) => {
  const { repo, store } = fixture(t);
  const id = randomUUID();
  const results = await Promise.all(
    Array.from({ length: 8 }, () => repo.reserve(store, id))
  );
  assert.equal(results.filter((r) => r.status === "duplicate").length, 7);
  const result = results.find((r) => r.status === "reserved")!;
  if (result.status !== "reserved") assert.fail();
  await repo.transition(result.slot, "started");
  await repo.transition(result.slot, "unknown");
  await assert.rejects(repo.transition(result.slot, "released"), /conflict/);
  assert.equal((await repo.status(store)).remaining, 19);
});
test("RAG-07 renew at midnight Sao Paulo without carryover", async (t) => {
  const { repo, store, next } = fixture(t);
  const id = randomUUID();
  const first = await repo.reserve(store, id);
  assert.equal(first.quota.renewsAt, "2027-01-01T03:00:00.000Z");
  next();
  assert.equal((await repo.status(store)).remaining, 20);
  const result = await repo.reserve(store, id);
  if (result.status !== "reserved") assert.fail();
  await repo.transition(result.slot, "released");
  assert.equal((await repo.status(store)).remaining, 20);
});
