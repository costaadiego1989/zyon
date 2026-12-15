import test from "node:test";
import assert from "node:assert/strict";
import { optimizationSeed } from "../../../../seeds/dashboard-optimization.js";
import { intentSummary } from "./intent-summary.js";
import type { PrismaClient } from "@prisma/client";
test("MEM-02 consent and period scoped signals exclude unrelated stores and buyer fields", async () => {
  await optimizationSeed(async (tx, merchantId) => {
    const db = tx as PrismaClient;
    const now = new Date("2026-12-11T12:00:00Z");
    await tx.customerIntentRecord.updateMany({
      where: { merchantId },
      data: { behavioralSignalsJson: { items_viewed: 4, comparisons_made: 0 } },
    });
    const data = await intentSummary(db, merchantId, 30, now);
    assert.deepEqual(data.behavior, [{ label: "items_viewed", count: 1 }]);
    assert.deepEqual(data.interests, [{ label: "livros", count: 1 }]);
    assert.deepEqual(data.intent, [{ label: "ready_to_buy", count: 1 }]);
    assert.deepEqual(data.urgency, [{ label: "high", count: 1 }]);
    assert.equal(JSON.stringify(data).includes(merchantId), false);
    assert.deepEqual((await intentSummary(db, merchantId, 7, now)).intent, []);
    assert.deepEqual((await intentSummary(db, "other", 30, now)).intent, []);
    await tx.buyerIntentMemoryConsent.updateMany({
      where: { merchantId },
      data: { optedIn: false },
    });
    assert.deepEqual((await intentSummary(db, merchantId, 30, now)).intent, []);
  });
});
