import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { idleFixture } from "../../../whatsapp-channel/application/services/__tests__/idle-recovery.fixture.js";
import { PrismaCheckoutRepository } from "../../../checkout/infrastructure/prisma/prisma-checkout.repository.js";
import { InMemoryRecoveryAttemptRepository } from "../repositories/in-memory-recovery-attempt.repository.js";
import { InMemoryBuyerPurchaseHistoryRepository } from "../../../buyer-purchase-history/infrastructure/in-memory-buyer-purchase-history.repository.js";
import { merchantRules } from "../../../checkout/__tests__/checkout-test-fixtures.js";
import type { AttemptCartRecoveryInput } from "../../application/use-cases/attempt-cart-recovery.use-case.js";
import { RecoveryScannerJob } from "./recovery-scanner.job.js";

async function ready(t: TestContext) {
  const fixture = await idleFixture(t);
  const { db, scope, old } = fixture;
  t.mock.method(Math, "random", () => 0);
  const items = [{ sku: "sku", quantity: 1 }];
  const where = { merchantId_sessionId: scope };
  await db.checkoutSession.update({ where, data: { cart: { items }, triggerAgent: true, abandonmentScore: .8, updatedAt: old } });
  t.after(async () => {
    await db.storefrontCart.deleteMany({ where: scope });
    assert.equal(await db.storefrontCart.count({ where: scope }), 0);
    await db.$disconnect();
  });
  await db.storefrontCart.create({ data: { ...scope, items, expiresAt: new Date(Date.now() + 3_600_000) } });
  await db.checkoutEvent.create({ data: { ...scope, eventName: "idle_30_seconds", occurredAt: old } });
  const attempts: AttemptCartRecoveryInput[] = [];
  const scanner = new RecoveryScannerJob(new PrismaCheckoutRepository(db), new InMemoryRecoveryAttemptRepository(),
    { getRules: async () => merchantRules(), updateRules: async () => merchantRules() },
    { getConfig: async () => ({ active_strategy: "personalized_cross_sell" }) } as never,
    new InMemoryBuyerPurchaseHistoryRepository(), db, { execute: async input => {
      if (input.merchantId === scope.merchantId) attempts.push(input);
      return { created: false };
    } });
  return { ...fixture, scanner, attempts, where };
}

test("Zyon_TIM_11", async t => {
  const { job, requests, advance, scanner, attempts, old, db, id, where } = await ready(t);
  await job().scan();
  assert.equal(requests.length, 1);
  advance(119_999);
  await scanner.scan();
  assert.equal(attempts.length, 0);
  advance(1);
  await scanner.scan();
  assert.equal(attempts.length, 1);
  assert.equal(attempts[0].lastBuyerActivityAt?.getTime(), old.getTime());
  assert.equal((await db.whatsAppSession.findUniqueOrThrow({ where: { id } })).lastActivityAt.getTime(), old.getTime());
  assert.equal((await db.checkoutSession.findUniqueOrThrow({ where })).updatedAt.getTime(), old.getTime());
});

test("Zyon_REC_01", async t => {
  const { advance, scanner, attempts, policy, db, where, old } = await ready(t);
  const timer = t.mock.method(globalThis, "setInterval", () => ({}));
  t.after(() => scanner.onModuleDestroy());
  scanner.start();
  assert.equal(timer.mock.calls[0].arguments[1], 60_000);
  timer.mock.restore();
  await policy({ mode: "fixed", text: "Ajuda", revision: 1 }, { idleSeconds: 600 });
  const activity = new Date(old.getTime() + 60_000);
  await db.checkoutSession.update({ where, data: { updatedAt: activity } });
  advance(179_000);
  await scanner.scan();
  assert.equal(attempts.length, 0);
  advance(300_999);
  await scanner.scan();
  assert.equal(attempts.length, 0);
  advance(1);
  await scanner.scan();
  assert.equal(attempts.length, 1);
  assert.equal(attempts[0].lastBuyerActivityAt?.getTime(), activity.getTime());
  await scanner.onModuleDestroy();
});

test("a newer buyer message anchors recovery even if checkout is older, and re-entry invalidates the reservation", async t => {
  const { advance, activity, scanner, attempts, old } = await ready(t);
  const last = new Date(old.getTime() + 60_000);
  await activity(last);
  advance(180_000);
  await scanner.scan();
  assert.equal(attempts.length, 1);
  assert.equal(attempts[0].lastBuyerActivityAt?.getTime(), last.getTime());
  await activity(new Date(Date.now()));
  await assert.rejects(attempts[0].assertDispatchAuthorized!(), /recovery_authority_changed/);
});
