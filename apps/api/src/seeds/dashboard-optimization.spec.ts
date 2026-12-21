import test from "node:test";
import assert from "node:assert/strict";
import { optimizationSeed, scenarios } from "./dashboard-optimization.js";
test("OPT-01 deterministic scenarios with distinct run ids", async () => {
  const ids = new Set<string>();
  for (let i = 0; i < 2; i++)
    await optimizationSeed(async (tx, merchantId) => {
      ids.add(merchantId);
      const rows = await tx.checkoutSession.findMany({ where: { merchantId } });
      assert.equal(rows.length, 4);
      for (const name of scenarios)
        assert.equal(
          rows.find((r) => r.sessionId === merchantId + "_" + name)?.cohort,
          name === "holdout" ? "holdout" : "treatment"
        );
    });
  assert.equal(ids.size, 2);
});
test("OPT-06 rollback even after failed experiment", async () => {
  await assert.rejects(
    optimizationSeed(async (tx, merchantId) => {
      assert.equal(
        await tx.customerIntentRecord.count({ where: { merchantId } }),
        1
      );
      throw Error("experiment_failed");
    }),
    /experiment_failed/
  );
});

test("cleanup removes failed dashboard samples and preserves the original error", async () => {
  const failure = new Error("check_failed");
  let owner = "";
  await assert.rejects(optimizationSeed(async (_tx, merchantId) => {
    owner = merchantId;
    throw failure;
  }), error => error === failure);
  assert.match(owner, /^optimization_/);
  const { PrismaClient } = await import("@prisma/client");
  const db = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL! } } });
  try {
    assert.equal(await db.merchant.count({ where: { id: owner } }), 0);
    assert.equal(await db.checkoutSession.count({ where: { merchantId: owner } }), 0);
    assert.equal(await db.checkoutSetting.count({ where: { merchantId: owner } }), 0);
    assert.equal(await db.customerIntentRecord.count({ where: { merchantId: owner } }), 0);
    assert.equal(await db.buyerIntentMemoryConsent.count({ where: { merchantId: owner } }), 0);
  } finally {
    await db.$disconnect();
  }
});
