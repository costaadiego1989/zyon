import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { RecoveryFollowUpJob } from "../infrastructure/jobs/recovery-follow-up.job.js";

async function fixture(t: TestContext) {
  const url = process.env.DASHBOARD_TEST_DATABASE_URL;
  if (
    !url ||
    !["localhost", "127.0.0.1"].includes(new URL(url).hostname) ||
    new URL(url).pathname !== "/dashboard_test"
  )
    throw Error("dashboard_local_postgres_required");
  const db = new PrismaClient({ datasources: { db: { url } } });
  const merchantId = randomUUID(),
    sessionId = randomUUID(),
    globalUserId = randomUUID();
  const now = new Date("2026-12-15T10:00:00Z");
  const activity = new Date(now.getTime() - 86400000);
  t.after(async () => {
    await db.recoveryAttempt.deleteMany({ where: { merchantId } });
    await db.$disconnect();
  });
  const attempt = await db.recoveryAttempt.create({
    data: {
      merchantId,
      sessionId,
      globalUserId,
      abandonmentReason: "hesitation",
      abandonmentScore: 0.9,
      strategyJson: { type: "offer_free_shipping" },
      channel: "email",
      sentAt: activity,
      status: "sent",
      lastBuyerActivityAt: activity,
    },
  });
  for (const step of [1, 2]) {
    const dueAt = new Date(now.getTime() + (step - 1) * 172800000);
    await db.recoveryFollowUp.create({
      data: {
        merchantId,
        sessionId,
        attemptId: attempt.id,
        step,
        dueAt,
        expiresAt: new Date(dueAt.getTime() + 86400000),
      },
    });
  }
  const scoped = db.$extends({
    query: {
      recoveryFollowUp: {
        async findMany({ args, query }) {
          return query({ ...args, where: { ...args.where, merchantId } });
        },
      },
      merchant: {
        async findUnique() {
          return { name: "Test" };
        },
      },
    },
  });
  let allowed = true;
  const sent: string[] = [];
  const services = [
    scoped,
    { getSession: async () => ({ globalUserId, updatedAt: activity }) },
    {
      findByGlobalUserId: async () => ({
        globalUserId,
        email: "fixture@example.test",
      }),
    },
    { canContact: async () => allowed },
    {
      execute: async (input: {
        assertDispatchAuthorized: (channel: string) => Promise<void>;
        correlationId: string;
      }) => {
        await input.assertDispatchAuthorized("email");
        sent.push(input.correlationId);
        return {
          status: "sent",
          channel: "email",
          messageId: "local-" + input.correlationId,
        };
      },
    },
    { execute: async () => "https://example.test/cart" },
    { isStillEligible: async () => true },
    { getConfig: async () => ({ active_strategy: "offer_free_shipping" }) },
  ] as unknown as ConstructorParameters<typeof RecoveryFollowUpJob>;
  return {
    sent,
    run: (time = now) => new RecoveryFollowUpJob(...services).runOnce(time),
    revoke: () => {
      allowed = false;
    },
    buy: () =>
      db.recoveryAttempt.update({
        where: { id: attempt.id },
        data: { status: "recovered", recoveredAt: now },
      }),
    rows: () =>
      db.recoveryFollowUp.findMany({
        where: { merchantId },
        orderBy: { step: "asc" },
      }),
  };
}
test("CHK-05 parallel workers and repeated abandonment dispatch at most once per step", async (t) => {
  const f = await fixture(t);
  await Promise.all([f.run(), f.run()]);
  await f.run();
  assert.deepEqual(
    (await f.rows()).map((r) => r.status),
    ["sent", "pending"]
  );
  const later = new Date("2026-12-17T10:00:00Z");
  await Promise.all([f.run(later), f.run(later)]);
  assert.deepEqual(
    f.sent,
    (await f.rows()).map((r) => r.id)
  );
});
for (const stop of ["buy", "revoke"] as const)
  test("CHK-06 no automatic reminder after " + stop, async (t) => {
    const f = await fixture(t);
    await f[stop]();
    await f.run();
    assert.deepEqual(f.sent, []);
    assert.deepEqual(
      (await f.rows()).map((r) => r.status),
      ["cancelled", "cancelled"]
    );
  });
