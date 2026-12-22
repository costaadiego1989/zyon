import assert from "node:assert/strict";
import test from "node:test";
import { idleFixture } from "../src/modules/whatsapp-channel/application/services/__tests__/idle-recovery.fixture.js";
import { RecoveryScannerJob } from "../src/modules/cart-recovery/infrastructure/jobs/recovery-scanner.job.js";
import { PrismaCheckoutRepository } from "../src/modules/checkout/infrastructure/prisma/prisma-checkout.repository.js";
import { merchantRules } from "../src/modules/checkout/__tests__/checkout-test-fixtures.js";

test("Zyon_SCH_03", async t => {
  const { db, job, scope, id, old, advance, requests, merchantId, activity } = await idleFixture(t);
  const items = [{sku:"sku", quantity:1}];
  const where = { merchantId_sessionId:scope };
  t.after(async () => { await db.storefrontCart.deleteMany({where:scope}); await db.$disconnect(); });
  await db.storefrontCart.create({data:{...scope,items,expiresAt:new Date(Date.now()+3600000)}});
  await db.checkoutSession.update({ where,data:{cart:{items},updatedAt:old} });
  const repo = new PrismaCheckoutRepository(db);
  t.mock.method(repo, "findSessionsWithTrigger", async () => { throw new Error("unexpected full scan"); });
  const sent: string[] = [];
  const scanner = new RecoveryScannerJob(repo, { existsForSession: async () => false } as never,
    {getRules:async()=>merchantRules()} as never,{getConfig:async()=>({active_strategy:"personalized_cross_sell"})} as never,
    {getContext:async()=>undefined} as never,db,{ execute:async input => {
      await input.assertDispatchAuthorized?.();
      sent.push(input.sessionId);
      return {created:false};
    }});
  const idle = job();
  // Reproduce cancelled tenants left before our notification by another replica.
  await db.$executeRaw`INSERT INTO recovery_lanes(kind,merchant_id,next_at)
    SELECT 'idle', ${merchantId}||'_'||i, timezone('UTC',now())-interval '1 hour'
    FROM generate_series(1,35) i`;
  t.after(async () => {
    await db.$executeRaw`DELETE FROM recovery_lanes WHERE merchant_id=${merchantId}
      OR starts_with(merchant_id, ${merchantId}||'_')`;
    await db.$disconnect();
  });
  const key = { merchantId, sourceId: id, kind:"idle", dueAt:new Date(Date.now()),lease:"test",failures:0 } as const;
  await idle.processScheduled({...key,merchantId:"wrong"});
  assert.equal(requests.length,0);
  await Promise.all([idle.runScheduled(),job().runScheduled()]);
  assert.equal(requests.length,1);
  await scanner.runScheduled();
  assert.equal((await db.checkoutSession.findUniqueOrThrow({where})).triggerAgent,true);
  advance(119999);
  await scanner.runScheduled();
  assert.deepEqual(sent,[]);
  await activity(new Date(Date.now()));
  advance(299999);
  await scanner.runScheduled();
  assert.deepEqual(sent,[]);
  advance(1);
  await scanner.runScheduled();
  await scanner.runScheduled();
  assert.deepEqual(sent,[scope.sessionId]);
  assert.equal(repo.findSessionsWithTrigger.mock.calls.length,0);
  await scanner.onModuleDestroy();
  await idle.onModuleDestroy();
});
