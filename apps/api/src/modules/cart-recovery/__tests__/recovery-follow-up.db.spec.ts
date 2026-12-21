import test, { type TestContext } from "node:test";
import { recoveryFlow } from "./recovery-flow.js";
import { idleFixture } from "../../whatsapp-channel/application/services/__tests__/idle-recovery.fixture.js";
import { PrismaCheckoutRepository } from "../../checkout/infrastructure/prisma/prisma-checkout.repository.js";
import { AttemptCartRecoveryUseCase } from "../application/use-cases/attempt-cart-recovery.use-case.js";
import { GenerateRecoveryLinkUseCase } from "../application/use-cases/generate-recovery-link.use-case.js";
import { RecoveryLinkTokenService } from "../domain/recovery-link-token.service.js";
import { RecoveryResumeOriginService } from "../application/services/recovery-resume-origin.service.js";
import { SendWhatsAppMessageUseCase } from "../../whatsapp-templates/application/use-cases/send-whatsapp-message.use-case.js";
import { PrismaWhatsAppTemplateRepository } from "../../whatsapp-templates/infrastructure/repositories/prisma-whatsapp-template.repository.js";
import { RecoveryVersionResolver } from "../application/services/recovery-version-resolver.js";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { RecoveryAttempt } from "../domain/entities/recovery-attempt.entity.js";
import { PrismaRecoveryAttemptRepository } from "../infrastructure/repositories/prisma-recovery-attempt.repository.js";
import { PrismaRecoveryTemplateLifecycleRepository } from "../../whatsapp-templates/infrastructure/repositories/prisma-recovery-template-lifecycle.repository.js";
import { RecoveryFollowUpJob } from "../infrastructure/jobs/recovery-follow-up.job.js";
import { RecoveryScannerJob } from "../infrastructure/jobs/recovery-scanner.job.js";

// This suite cannot connect to a deployment or inherit DATABASE_URL.
const url = "postgresql://recovery_test:recovery_local_test@127.0.0.1:15439/recovery_test";
const firstSentAt = new Date("2026-11-23T15:00:00.000Z");
const hour = 3_600_000;

test("recovery reliability on disposable PostgreSQL", async t => {
  const db = new PrismaClient({ datasources: { db: { url } } });
  const owned: string[] = [];
  const fixtures: string[] = [];
  t.beforeEach(async () => {
    await db.recoveryFollowUp.updateMany({ where: { merchantId: { in: owned }, status: "pending" }, data: { status: "cancelled", reason: "fixture_closed" } });
  });
  const create = async (options: { legacy?: boolean; expiredCart?: boolean; realEligibility?: boolean } = {}) => {
    const merchantId = `recovery-test-${randomUUID()}`;
    owned.push(merchantId);
    const sessionId = randomUUID(), attemptId = `rec_test_${randomUUID()}`, buyerId = `buyer_test_${randomUUID()}`;
    fixtures.push(attemptId);
    const activity = new Date(firstSentAt.getTime() - 5 * 60_000);
    const cart = { items: [{ sku: "item-a", quantity: 1 }], cart_ref: sessionId };
    await db.merchant.create({ data: { id: merchantId, name: "Test Store" } });
    await db.checkoutSession.create({ data: { merchantId, sessionId, globalUserId: buyerId, conversationId: sessionId,
      cart, abandonmentScore: 0.67, triggerAgent: true, createdAt: activity, updatedAt: activity } });
    await db.storefrontCart.create({ data: { merchantId, sessionId, items: cart.items,
      expiresAt: new Date(firstSentAt.getTime() + (options.expiredCart ? -1 : 72 * hour - 5 * 60_000)) } });
    const attempt = new RecoveryAttempt({ id: attemptId, merchantId, sessionId, globalUserId: buyerId,
      abandonmentReason: "hesitation", abandonmentScore: 0.67, strategy: { type: "personalized_cross_sell", suggested_skus: [] },
      channel: "none", sentAt: null, status: "pending", recoveredAt: null, recoveredOrderId: null,
      createdAt: firstSentAt, lastBuyerActivityAt: options.legacy ? null : activity });
    const repository = new PrismaRecoveryAttemptRepository(db);
    assert.equal(await repository.createIfAbsent(attempt), true);
    await repository.save(attempt.withDeliveryMetadata({ providerMessageId: "email-first", fallbackReason: "provider_rate_limited" }).markSent(firstSentAt, "email"));
    const state = { contacts: 0, links: 0, eligible: true, consent: true, strategy: "personalized_cross_sell", outcome: "sent", resumeDuringSend: false,
      acceptGate: null as Promise<void> | null, onSendEntered: null as (() => void) | null };
    const sessions = { getSession: async () => db.checkoutSession.findUnique({ where: { merchantId_sessionId: { merchantId, sessionId } } }) };
    const buyers = { findByGlobalUserId: async () => ({ globalUserId: buyerId, displayName: "Ana", phone: "11999991111", email: "ana@example.test" }) };
    const sender = { execute: async (input: any) => {
      if (state.resumeDuringSend) await db.checkoutSession.update({ where: { merchantId_sessionId: { merchantId, sessionId } }, data: { updatedAt: new Date(firstSentAt.getTime() + hour) } });
      try { await input.assertDispatchAuthorized(); }
      catch { return { channel: "none", status: "skipped", reason: "notification_authority_changed" }; }
      state.onSendEntered?.();
      if (state.acceptGate) await state.acceptGate;
      state.contacts++;
      return { channel: "whatsapp_template", status: state.outcome, messageId: state.outcome === "sent" ? `wamid.${state.contacts}` : "", reason: state.outcome === "uncertain" ? "provider_acceptance_unknown" : undefined };
    } };
    const links = { execute: async () => `https://shop.example.test/recover/${++state.links}` };
    const scanner = new RecoveryScannerJob(sessions as any, {} as any, {} as any, {} as any, {} as any, db, {} as any);
    const job = (database: PrismaClient = db) => new RecoveryFollowUpJob(database, sessions as any, buyers as any,
      { canContact: async () => state.consent } as any, sender as any, links as any,
      { isStillEligible: async (session: any) => state.eligible && (!options.realEligibility || await scanner.isStillEligible(session)) } as any,
      { getConfig: async () => ({ active_strategy: state.strategy }) } as any);
    const steps = () => db.recoveryFollowUp.findMany({ where: { attemptId }, orderBy: { step: "asc" } });
    return { merchantId, sessionId, attemptId, buyerId, activity, attempt, repository, state, job, steps };
  };

  try {
    await t.test("first acceptance atomically persists diagnostics, exactly two due times and cart retention", async () => {
      const f = await create();
      const rows = await f.steps();
      assert.equal(rows.length, 2);
      assert.deepEqual(rows.map(r => r.dueAt.toISOString()), ["2026-11-24T15:00:00.000Z", "2026-11-26T15:00:00.000Z"]);
      assert.equal(rows[1].expiresAt.toISOString(), "2026-11-27T15:00:00.000Z");
      const persisted = await f.repository.findById(f.attemptId);
      assert.deepEqual(persisted?.deliveryMetadata, { providerMessageId: "email-first", fallbackReason: "provider_rate_limited" });
      const cart = await db.storefrontCart.findUniqueOrThrow({ where: { merchantId_sessionId: { merchantId: f.merchantId, sessionId: f.sessionId } } });
      assert.equal(cart.expiresAt.toISOString(), rows[1].expiresAt.toISOString());
      await f.repository.save(persisted!);
      assert.equal((await f.steps()).length, 2);
    });

    await t.test("historical attempts are not backfilled and expired carts are not revived", async () => {
      const legacy = await create({ legacy: true });
      assert.equal((await legacy.steps()).length, 0);
      const expired = await create({ expiredCart: true });
      const cart = await db.storefrontCart.findUniqueOrThrow({ where: { merchantId_sessionId: { merchantId: expired.merchantId, sessionId: expired.sessionId } } });
      assert.ok(cart.expiresAt < firstSentAt);
    });

    await t.test("scheduling failure rolls back the sent transition", async () => {
      const f = await create({ legacy: true });
      const pending = new RecoveryAttempt({ ...f.attempt.props, id: `rec_rollback_${randomUUID()}`, lastBuyerActivityAt: f.activity });
      fixtures.push(pending.id);
      await db.recoveryAttempt.create({ data: { id: pending.id, merchantId: f.merchantId, sessionId: f.sessionId, globalUserId: f.buyerId,
        abandonmentReason: "hesitation", abandonmentScore: 0.67, strategyJson: { type: "personalized_cross_sell" }, channel: "none", status: "pending", createdAt: firstSentAt } });
      const failing = { $transaction: (fn: any) => db.$transaction(tx => fn(new Proxy(tx, { get(target, key) {
        if (key === "recoveryFollowUp") return { createMany: async () => { throw Error("injected scheduling failure"); } };
        return Reflect.get(target, key);
      } }))) };
      await assert.rejects(new PrismaRecoveryAttemptRepository(failing as any).save(pending.markSent(firstSentAt, "email")), /injected scheduling failure/);
      assert.equal((await db.recoveryAttempt.findUniqueOrThrow({ where: { id: pending.id } })).status, "pending");
      assert.equal(await db.recoveryFollowUp.count({ where: { attemptId: pending.id } }), 0);
    });

    await t.test("24h and 72h each send once with fresh links; restarts never produce a fourth contact", async () => {
      const f = await create();
      await f.job().runOnce(new Date(firstSentAt.getTime() + 24 * hour - 1));
      assert.equal(f.state.contacts, 0);
      await f.job().runOnce(new Date(firstSentAt.getTime() + 24 * hour));
      assert.equal(f.state.contacts, 1);
      assert.deepEqual((await f.steps()).map(r => r.status), ["sent", "pending"]);
      await f.job().runOnce(new Date(firstSentAt.getTime() + 72 * hour));
      await f.job().runOnce(new Date(firstSentAt.getTime() + 80 * hour));
      assert.equal(f.state.contacts, 2);
      assert.equal(f.state.links, 2);
      assert.deepEqual((await f.steps()).map(r => r.providerMessageId), ["wamid.1", "wamid.2"]);
    });

    await t.test("two replicas arbitrate a due contact in PostgreSQL", { timeout: 10000 }, async () => {
      const f = await create();
      let release!: () => void, firstEntered!: () => void, secondEntered!: () => void, entered = 0;
      f.state.acceptGate = new Promise(resolve => { release = resolve; });
      const firstReady = new Promise<void>(resolve => { firstEntered = resolve; });
      const secondReady = new Promise<void>(resolve => { secondEntered = resolve; });
      f.state.onSendEntered = () => { if (++entered === 1) firstEntered(); else secondEntered(); };
      let releaseReads!: () => void, reads = 0;
      const bothRead = new Promise<void>(resolve => { releaseReads = resolve; });
      const delegate = new Proxy(db.recoveryFollowUp, { get(target, key) {
        if (key !== "findMany") return Reflect.get(target, key);
        return async (args: any) => {
          const rows = await db.recoveryFollowUp.findMany(args);
          if (++reads === 2) releaseReads();
          await bothRead;
          return rows;
        };
      } });
      const racing = new Proxy(db, { get(target, key) { return key === "recoveryFollowUp" ? delegate : Reflect.get(target, key); } });
      const first = f.job(racing).runOnce(new Date(firstSentAt.getTime() + 24 * hour));
      const second = f.job(racing).runOnce(new Date(firstSentAt.getTime() + 24 * hour));
      await firstReady;
      // The winner holds the simulated provider request open until the other
      // replica either loses its DB claim or incorrectly reaches dispatch.
      await Promise.race([first, second, secondReady]);
      release();
      await Promise.all([first, second]);
      assert.equal(f.state.contacts, 1);
    });

    for (const change of ["purchase", "resume", "consent", "payment", "strategy", "whatsapp_resume", "whatsapp_resume_e164", "identity"]) {
      await t.test(`${change} cancels both reminders before contact`, async () => {
        const f = await create();
        if (change === "purchase") await db.recoveryAttempt.update({ where: { id: f.attemptId }, data: { status: "recovered" } });
        if (change === "resume") await db.checkoutSession.update({ where: { merchantId_sessionId: { merchantId: f.merchantId, sessionId: f.sessionId } }, data: { updatedAt: firstSentAt } });
        if (change === "consent") f.state.consent = false;
        if (change === "payment") f.state.eligible = false;
        if (change === "strategy") f.state.strategy = "offer_coupon";
        if (change === "identity") await db.checkoutSession.update({ where: { merchantId_sessionId: { merchantId: f.merchantId, sessionId: f.sessionId } }, data: { globalUserId: "different-buyer" } });
        if (change.startsWith("whatsapp_resume")) await db.whatsAppSession.create({ data: { merchantId: f.merchantId, buyerPhone: change === "whatsapp_resume_e164" ? "+5511999991111" : "5511999991111", deviceId: "META_CLOUD:test", lastActivityAt: new Date(firstSentAt.getTime() + hour) } });
        await f.job().runOnce(new Date(firstSentAt.getTime() + 24 * hour));
        assert.equal(f.state.contacts, 0);
        assert.deepEqual((await f.steps()).map(r => r.status), ["cancelled", "cancelled"]);
      });
    }

    await t.test("resuming during provider verification blocks both channels and the later step", async () => {
      const f = await create(); f.state.resumeDuringSend = true;
      await f.job().runOnce(new Date(firstSentAt.getTime() + 24 * hour));
      assert.equal(f.state.contacts, 0);
      assert.deepEqual((await f.steps()).map(r => r.status), ["cancelled", "cancelled"]);
    });

    for (const cause of ["completed_order", "approved_payment", "empty_cart", "new_cart_owner"]) await t.test(`real persisted ${cause} cancels follow-ups without relying on the initial recovery outcome event`, async () => {
      const f = await create({ realEligibility: true });
      if (cause === "completed_order") await db.completedOrder.create({ data: { merchantId: f.merchantId, sessionId: f.sessionId,
        externalOrderId: randomUUID(), orderTotal: 10, currency: "BRL", completedAt: firstSentAt } });
      if (cause === "approved_payment") await db.paymentIntent.create({ data: { id: randomUUID(), merchantId: f.merchantId, sessionId: f.sessionId,
        idempotencyKey: randomUUID(), amountCents: 1000, currency: "BRL", method: "pix", status: "approved" } });
      if (cause === "empty_cart") await db.checkoutSession.update({ where: { merchantId_sessionId: { merchantId: f.merchantId, sessionId: f.sessionId } }, data: { cart: { items: [] } } });
      if (cause === "new_cart_owner") await db.checkoutSession.create({ data: { merchantId: f.merchantId, sessionId: randomUUID(), globalUserId: f.buyerId,
        conversationId: f.sessionId, cart: { cart_ref: f.sessionId, items: [{ sku: "item-a", quantity: 1 }] }, createdAt: firstSentAt, updatedAt: firstSentAt } });
      await f.job().runOnce(new Date(firstSentAt.getTime() + 24 * hour));
      assert.equal(f.state.contacts, 0);
      assert.deepEqual((await f.steps()).map(r => r.status), ["cancelled", "cancelled"]);
    });

    await t.test("ambiguous acceptance holds the original step and cancels further automatic contacts", async () => {
      const f = await create(); f.state.outcome = "uncertain";
      await f.job().runOnce(new Date(firstSentAt.getTime() + 24 * hour));
      await f.job().runOnce(new Date(firstSentAt.getTime() + 72 * hour));
      assert.equal(f.state.contacts, 1);
      assert.deepEqual((await f.steps()).map(r => r.status), ["unknown", "cancelled"]);
    });

    await t.test("a crash after dispatch claim is held without replay on restart", async () => {
      const f = await create(); const [first] = await f.steps();
      await db.recoveryFollowUp.update({ where: { id: first.id }, data: { status: "dispatching" } });
      await f.job().runOnce(new Date(firstSentAt.getTime() + 72 * hour));
      assert.equal(f.state.contacts, 0);
      assert.deepEqual((await f.steps()).map(r => r.status), ["dispatching", "cancelled"]);
    });

    await t.test("an outage skips an expired earlier contact instead of sending two reminders together", async () => {
      const f = await create();
      await f.job().runOnce(new Date(firstSentAt.getTime() + 72 * hour));
      assert.equal(f.state.contacts, 1);
      assert.deepEqual((await f.steps()).map(r => r.status), ["cancelled", "sent"]);
    });

    await t.test("database prevents an unauthorized fourth campaign stage", async () => {
      const f = await create();
      await assert.rejects(db.recoveryFollowUp.create({ data: { merchantId: f.merchantId, sessionId: f.sessionId, attemptId: f.attemptId, step: 3, dueAt: firstSentAt, expiresAt: firstSentAt } }));
    });

    await t.test("disconnected templates cannot starve an active store's approval polling", async () => {
      const active = await create(), disconnected = await create();
      await db.whatsAppChannelConfig.create({ data: { merchantId: active.merchantId, enabled: true, status: "ACTIVE", provider: "META_CLOUD" } });
      await db.postSaleMessageTemplate.createMany({ data: Array.from({ length: 200 }, (_, index) => ({ id: `poll-${randomUUID()}`, merchantId: disconnected.merchantId,
        type: `legacy-${index}`, channel: "whatsapp", name: "Disconnected", body: "Hello", isActive: true, metaNextCheckAt: new Date(0) })) });
      // The same registered type may exist once per tenant. Add enough disconnected
      // tenants with the real type to exceed the old 50-row polling batch.
      const rows = Array.from({ length: 60 }, () => ({ merchantId: `disconnected-${randomUUID()}`, type: "cart_recovery", channel: "whatsapp", name: "Disconnected", body: "Hello", metaNextCheckAt: new Date(0) }));
      await db.postSaleMessageTemplate.createMany({ data: rows });
      await db.postSaleMessageTemplate.create({ data: { merchantId: active.merchantId, type: "cart_recovery", channel: "whatsapp", name: "Active", body: "Hello", metaNextCheckAt: firstSentAt } });
      const repo = new PrismaRecoveryTemplateLifecycleRepository(db);
      const due = await repo.due(firstSentAt);
      assert.equal(due.length, 1);
      assert.equal(due[0].merchantId, active.merchantId);
      await repo.seedMerchantPage();
      assert.equal(await db.postSaleMessageTemplate.count({ where: { merchantId: disconnected.merchantId, type: "cart_recovery" } }), 0);
      await db.postSaleMessageTemplate.deleteMany({ where: { merchantId: { in: rows.map(r => r.merchantId) } } });
    });
  } finally {
    await db.recoveryAttempt.deleteMany({ where: { id: { in: fixtures } } });
    await db.postSaleMessageTemplate.deleteMany({ where: { merchantId: { in: owned } } });
    await db.whatsAppSession.deleteMany({ where: { merchantId: { in: owned } } });
    await db.paymentIntent.deleteMany({ where: { merchantId: { in: owned } } });
    await db.checkoutSession.deleteMany({ where: { merchantId: { in: owned } } });
    await db.storefrontCart.deleteMany({ where: { merchantId: { in: owned } } });
    await db.merchant.deleteMany({ where: { id: { in: owned } } });
    await db.$disconnect();
  }
});

async function followUpFlow(t: TestContext) {
  const f = await recoveryFlow(t);
  const { prisma, input, sessions, attempts, consent, save, sender, links, state, start, now } = f;
  for (const step of [0, 1, 2]) {
    await save(step, 1);
    await save(step, 1, "email");
  }
  await f.first().execute(input);
  const buyer = { globalUserId: input.globalUserId, phone: input.buyerPhone, email: input.buyerEmail, displayName: input.buyerName };
  const scanner = new RecoveryScannerJob(sessions, attempts, null as never, null as never, null as never, prisma, f.first());
  const job = () => new RecoveryFollowUpJob(prisma, sessions,
    { findByGlobalUserId: async () => buyer } as never, consent as never, sender, links, scanner,
    { getConfig: async () => ({ active_strategy: input.forcedStrategy!.type }) } as never);
  const run = async (hours: number) => {
    state.time = start + hours * hour;
    await Promise.all([job().runOnce(now()), job().runOnce(now())]);
  };
  const steps = () => prisma.recoveryFollowUp.findMany({ orderBy: { step: "asc" } });
  return { ...f, buyer, run, steps, job };
}

test("Zyon_TPL_09", async t => {
  const f = await followUpFlow(t);
  await f.save(1, 2);
  await f.run(24);
  await f.save(2, 2);
  await f.save(2, 3);
  await f.run(72);
  assert.deepEqual(f.posts.map(p => p.template.name), ["step_0_v1", "step_1_v2", "step_2_v3"]);
  const links = f.posts.map(p => new URL(p.template.components[0].parameters[1].text));
  assert.equal(new Set(links.map(l => l.href)).size, 3);
  for (const [step, hours] of [0, 24, 72].entries()) {
    const issuedAt = (f.start + hours * hour) / 1000;
    const token = links[step].searchParams.get("recovery");
    assert.equal(links[step].pathname, "/store/casa");
    assert.deepEqual(f.tokens.verify(token, issuedAt), { ...f.scope, issuedAt, expiresAt: issuedAt + 72 * 3600 });
    assert.throws(() => f.tokens.verify(token, issuedAt + 72 * 3600), /recovery_link_invalid_or_expired/);
  }
  assert.deepEqual((await f.steps()).map(r => [r.status, r.templateMerchantId, r.templateStep, r.templateChannel, r.templateRevision]),
    [["sent", "store-a", 1, "whatsapp", 2], ["sent", "store-a", 2, "whatsapp", 3]]);
  assert.equal(await f.prisma.recoveryAttempt.count(), 1);
  assert.deepEqual(f.state.reserved, ["recovery:cart-a:0", "recovery:cart-a:1", "recovery:cart-a:2"]);
});

test("Zyon_REC_03", async t => {
  for (const change of ["payment", "revoke"]) await t.test(`final ${change} blocks both reminders`, async t => {
    const f = await followUpFlow(t);
    const current = f.resolver.currentWhatsApp.bind(f.resolver);
    let checked = false;
    f.resolver.currentWhatsApp = async (...args) => {
      if (change === "payment") await f.sql.query("INSERT INTO payment_intents VALUES ('paid','store-a','cart-a','approved') ON CONFLICT DO NOTHING");
      else f.state.allowed.clear();
      checked = true;
      return current(...args);
    };
    await f.run(24);
    assert.ok(checked);
    assert.deepEqual((await f.steps()).map(row => row.status), ["cancelled", "cancelled"], change);
    await f.run(72);
    assert.equal(f.posts.length, 1, change);
    assert.equal(f.emails.length, 0, change);
  });
  for (const change of ["payment", "resume", "empty", "revoke", "recipient"]) {
    const f = await followUpFlow(t);
    const check = f.meta.syncStatus.bind(f.meta);
    f.meta.syncStatus = async (...args) => {
      if (change === "payment") await f.sql.query("INSERT INTO payment_intents VALUES ('paid','store-a','cart-a','approved') ON CONFLICT DO NOTHING");
      if (change === "resume") await f.prisma.checkoutSession.update({ where: f.where, data: { updatedAt: f.now() } });
      if (change === "empty") await f.prisma.checkoutSession.update({ where: f.where, data: { cart: { items: [] }, updatedAt: f.input.lastBuyerActivityAt } });
      if (change === "revoke") f.state.allowed.clear();
      if (change === "recipient") f.buyer.phone = "+5511999992222";
      return check(...args);
    };
    await f.run(24);
    assert.equal(f.posts.length, 1, change);
    assert.equal(f.emails.length, 0, change);
    assert.equal((await f.steps())[0].status, "cancelled", change);
    assert.equal((await f.steps())[0].reason, "notification_authority_changed", change);
    assert.ok(f.checks.some(c => c[1] === "step_1_v1"), change);
  }
});

test("Zyon_REC_04", async t => {
  await t.test("empty storefront cart overrides the checkout snapshot", async t => {
    const f = await followUpFlow(t);
    await f.prisma.storefrontCart.update({ where: f.where, data: { items: [] } });
    await f.run(24);
    assert.deepEqual((await f.steps()).map(row => row.status), ["cancelled", "cancelled"]);
    await f.run(72);
    assert.equal(f.posts.length, 1);
    assert.equal(f.emails.length, 0);
  });
  await t.test("zero quantity cancels a campaign even when the item is still listed", async t => {
    const f = await followUpFlow(t);
    await f.prisma.checkoutSession.update({ where: f.where, data: {
      cart: { cart_ref: "cart-a", items: [{ sku: "sku", quantity: 0 }] }, updatedAt: f.input.lastBuyerActivityAt } });
    await f.run(24);
    assert.deepEqual((await f.steps()).map(row => row.status), ["cancelled", "cancelled"]);
    assert.equal(f.posts.length, 1);
    assert.equal(f.emails.length, 0);
  });
  for (const change of ["payment", "checkout", "empty", "whatsapp"]) {
    const f = await followUpFlow(t);
    if (change === "payment") await f.sql.query("INSERT INTO payment_intents VALUES ('paid','store-a','cart-a','approved')");
    if (change === "checkout") await f.prisma.checkoutSession.update({ where: f.where, data: { updatedAt: f.now() } });
    if (change === "empty") await f.prisma.checkoutSession.update({ where: f.where, data: { cart: { items: [] }, updatedAt: f.input.lastBuyerActivityAt } });
    if (change === "whatsapp") await f.prisma.whatsAppSession.create({ data: {
      merchantId: f.input.merchantId, buyerPhone: "5511999991111", deviceId: "META_CLOUD:qa", lastActivityAt: new Date(f.start + hour),
    } });
    await f.run(24);
    assert.deepEqual((await f.steps()).map(row => row.status), ["cancelled", "cancelled"], change);
    await f.run(72);
    assert.equal(f.posts.length, 1, change);
    assert.equal(f.emails.length, 0, change);
  }
});

test("Zyon_REC_05", async t => {
  const f = await followUpFlow(t);
  f.state.allowed.delete("whatsapp");
  await f.save(1, 2, "email");
  await f.run(24);
  f.state.allowed.delete("email");
  await f.run(72);
  assert.equal(f.posts.length, 1);
  assert.equal(f.emails.length, 1);
  assert.match(f.emails[0], /Etapa 1 v2 para Ana/);
  assert.deepEqual((await f.steps()).map(row => [row.status, row.templateChannel, row.templateRevision]),
    [["sent", "email", 2], ["cancelled", null, null]]);
});

test("Zyon_REC_07", async t => {
  const f = await idleFixture(t);
  const { db, merchantId, scope, old, advance } = f;
  const where = { merchantId_sessionId: scope };
  const items = [{ sku: "book", quantity: 1 }];
  const globalUserId = scope.sessionId;
  await db.checkoutSession.update({ where, data: { cart: { items }, updatedAt: old } });
  await db.storefrontCart.create({ data: { ...scope, items, expiresAt: new Date(Date.now() + 72 * hour) } });
  try {
    await f.job().scan();
    assert.equal(f.requests.length, 1);
    assert.equal((await f.rows())[0].state, "sent");
    assert.equal(await db.recoveryAttempt.count({ where: scope }), 0);
    advance(120_000);
    const sessions = new PrismaCheckoutRepository(db);
    const attempts = new PrismaRecoveryAttemptRepository(db);
    const versions = new PrismaRecoveryTemplateLifecycleRepository(db);
    const shared = new PrismaWhatsAppTemplateRepository(db);
    const resolver = new RecoveryVersionResolver(versions, shared, { createAndSubmit: async () => assert.fail(), syncStatus: async () => assert.fail() });
    const emails: string[] = [];
    const sender = new SendWhatsAppMessageUseCase(shared, undefined, undefined, { async send(mail) {
      emails.push(mail.html);
      return { status: "sent", messageId: "email-" + emails.length };
    } }, undefined, db, resolver);
    const links = new GenerateRecoveryLinkUseCase(db, sessions, new RecoveryLinkTokenService("test-only-synthetic-recovery-secret"),
      new RecoveryResumeOriginService(db, { findById: async () => ({ ...f.config, whatsappNumber: "+5511999993333" }) } as never));
    const consent = { canContact: async () => true, reserveCommercial: async () => true };
    const first = new AttemptCartRecoveryUseCase(attempts, { now: () => new Date(Date.now()) }, sender,
      () => links.execute(scope), consent);
    for (const step of [0, 1, 2]) await versions.saveStep(merchantId, "editor", {
      step, channel: "email", expectedRevision: 0, subject: "Loja", body: "Etapa " + step + " {{link}}", tone: "direct",
    }, null);
    const strategy = { type: "personalized_cross_sell" as const, suggested_skus: [] };
    const email = "test@example.invalid";
    const result = await first.execute({ ...scope, globalUserId, buyerEmail: email, lastBuyerActivityAt: old,
      forcedStrategy: strategy, abandonmentScore: .8, events: ["idle_30_seconds"],
      buyerHistory: { known_buyer: false, discount_sensitivity: "low", recent_skus: [] },
      merchantRules: { allowFreeShipping: false, maxDiscountPercent: 0 } });
    assert.equal(result.created, true);
    const scanner = new RecoveryScannerJob(sessions, attempts, null as never, null as never, null as never, db, first);
    const scoped = db.$extends({ query: { recoveryFollowUp: { findMany({ args, query }) {
      return query({ ...args, where: { ...args.where, merchantId } });
    } } } }) as unknown as PrismaClient;
    const job = () => new RecoveryFollowUpJob(scoped, sessions, { findByGlobalUserId: async () => ({ globalUserId, email }) } as never,
      consent as never, sender, links, scanner, { getConfig: async () => ({ active_strategy: strategy.type }) } as never);
    for (const elapsed of [24, 48, 1, 24]) {
      advance(elapsed * hour);
      await Promise.all([job().runOnce(new Date(Date.now())), job().runOnce(new Date(Date.now()))]);
    }
    assert.deepEqual(emails.map(html => html.match(/Etapa [0-2]/)?.[0]), ["Etapa 0", "Etapa 1", "Etapa 2"]);
    assert.equal(await db.recoveryFollowUp.count({ where: { ...scope, status: "sent" } }), 2);
    assert.equal(await db.recoveryMessage.count({ where: { merchantId, status: "accepted" } }), 3);
    assert.equal(f.requests.length, 1);
  } finally {
    await db.recoveryMessage.deleteMany({ where: { merchantId } });
    await db.recoveryAttempt.deleteMany({ where: scope });
    await db.storefrontCart.deleteMany({ where: scope });
    assert.equal(await db.recoveryMessage.count({ where: { merchantId } }), 0);
    assert.equal(await db.recoveryAttempt.count({ where: scope }), 0);
  }
});

test("a transport timeout prevents replay and a later send after restart", async t => {
  const f = await followUpFlow(t);
  f.state.timeout = true;
  await f.run(24);
  await f.run(25);
  await f.run(72);
  assert.equal(f.posts.length, 2);
  assert.equal(f.emails.length, 0);
  assert.deepEqual((await f.steps()).map(r => [r.status, r.templateRevision]), [["unknown", 1], ["cancelled", null]]);
});

test("a long outage expires step one before resolving only the last approved revision", async t => {
  const f = await followUpFlow(t);
  await f.run(72);
  assert.deepEqual(f.posts.map(post => post.template.name), ["step_0_v1", "step_2_v1"]);
  assert.deepEqual((await f.steps()).map(r => r.status), ["cancelled", "sent"]);
});

test("minute polling never dispatches outside the two windows or after a denied commercial reservation", async t => {
  const f = await followUpFlow(t);
  const timer = t.mock.method(globalThis, "setInterval", () => ({}));
  const worker = f.job();
  worker.onModuleInit();
  worker.onModuleDestroy();
  assert.equal(timer.mock.calls[0].arguments[1], 60_000);
  timer.mock.restore();
  await f.run(23);
  assert.deepEqual((await f.steps()).map(r => r.status), ["pending", "pending"]);
  f.consent.reserveCommercial = async () => false;
  await f.run(24);
  assert.equal((await f.steps())[0].reason, "commercial_limit_reached");
  f.consent.reserveCommercial = async () => true;
  await f.run(96);
  assert.equal((await f.steps())[1].reason, "contact_window_expired");
  assert.equal(f.posts.length, 1);
  assert.equal(f.emails.length, 0);
});
