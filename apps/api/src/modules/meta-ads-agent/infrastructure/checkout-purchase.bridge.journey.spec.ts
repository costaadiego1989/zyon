import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { InMemoryDomainEventBus } from "../../../shared/events/in-memory-domain-event-bus.js";
import { checkoutSession, testCart } from "../../checkout/__tests__/checkout-test-fixtures.js";
import { journeyDatabase } from "../../checkout/__tests__/journey-database.js";
import { JourneyProjector } from "../../checkout/infrastructure/jobs/journey-projector.js";
import { PrismaCheckoutRepository } from "../../checkout/infrastructure/prisma/prisma-checkout.repository.js";
import { AttributionService } from "../application/attribution.service.js";
import { CheckoutPurchaseBridge } from "./checkout-purchase.bridge.js";
import { CheckoutSessionBindingAdapter } from "./checkout-session-binding.adapter.js";
import { CommerceContextAdapter } from "./commerce-context.adapter.js";
import { PrismaMetaAdsRepository } from "./prisma-meta-ads.repository.js";

const merchantId = "store-a", sessionId = "checkout-a";
const approved = "2026-05-02T00:02:00.000Z";
const clock = () => new Date("2026-05-12T00:00:00Z");

async function setup(t: TestContext) {
  const { prisma, sql } = await journeyDatabase(t);
  const sessions = new PrismaCheckoutRepository(prisma);
  await sessions.createSessionIfAbsent(checkoutSession({ merchantId, sessionId,
    cart: testCart({ source: "storefront", cart_ref: "conversation-a" }) }), { serverChannel: "whatsapp" });
  await sql.query(`CREATE TABLE payment_intents(id TEXT PRIMARY KEY, merchant_id TEXT, session_id TEXT, status TEXT,
      amount_cents INT, approved_amount_cents INT, currency TEXT, amount_breakdown JSONB, status_history JSONB, updated_at TIMESTAMP);
    CREATE TABLE returns(id TEXT PRIMARY KEY,merchant_id TEXT,order_id TEXT);
    CREATE TABLE return_refunds(return_id TEXT,amount_in_cents INT,status TEXT);
    INSERT INTO completed_orders VALUES('order-a','store-a','checkout-a','external-a',120,'BRL',null,'2026-05-03');
    INSERT INTO payment_intents VALUES('intent-a','store-a','checkout-a','approved',12000,12000,'BRL',NULL,
      '[{"status":"approved","occurredAt":"2026-05-02T00:02:00Z"}]', '2026-05-04')`);
  const repo = new PrismaMetaAdsRepository(prisma);
  const commerce = new CommerceContextAdapter(prisma, {} as never, {} as never, {} as never, {}, clock);
  const attribution = new AttributionService(repo, commerce, {} as never, {} as never,
    Buffer.alloc(32, 1).toString("base64"), clock);
  const bus = new InMemoryDomainEventBus();
  const bridge = new CheckoutPurchaseBridge(repo, commerce, attribution, bus, false, clock,
    new CheckoutSessionBindingAdapter(sessions, prisma), prisma);
  bridge.onModuleInit();
  t.after(() => bridge.onModuleDestroy());
  const project = () => new JourneyProjector(prisma, bus).apply(merchantId);
  const completed = (payload: object, store = merchantId) => bus.publish({ merchantId: store, eventType: "order.completed",
    payload: { session_id: sessionId, order_total: 1, currency: "USD", ...payload } });
  const changed = (status: string) => bus.publish({ merchantId, eventType: "payment.status.changed",
    payload: { session_id: sessionId, payment_intent_id: "intent-a", status } });
  return { prisma, sql, repo, bridge, project, completed, changed };
}

test("external and internal redeliveries confirm one canonical payment with advertising disabled", async t => {
  const f = await setup(t);
  await Promise.all([f.completed({ external_order_id: "external-a" }), f.completed({ order_id: "order-a" })]);
  await f.completed({ external_order_id: "order-a" });
  await f.project();
  const payments = await f.prisma.salesJourneyEvent.findMany({ where: { stage: "payment_confirmed" } });
  assert.deepEqual(payments.map(p => [p.orderId, p.occurredAt.toISOString()]), [["order-a", approved]]);
  const [purchase] = await f.prisma.salesJourneyPurchase.findMany();
  assert.equal(purchase.orderId, "order-a");
  assert.equal(purchase.paidAt.toISOString(), approved);
  const journey = await f.prisma.salesJourney.findFirstOrThrow();
  assert.equal(journey.entryChannel, "whatsapp");
  assert.equal(journey.paymentConfirmedAt?.toISOString(), approved);
  assert.deepEqual((await f.repo.read(merchantId)).purchases ?? {}, {});
});

test("distinct internal paid orders linked to one checkout convert one journey and count twice", async t => {
  const f = await setup(t);
  await f.sql.query("INSERT INTO completed_orders VALUES('order-b','store-a','checkout-a','external-b',120,'BRL',null,'2026-05-03')");
  await f.completed({ order_id: "order-a" });
  await f.completed({ external_order_id: "external-b" });
  await f.project();
  const [journey] = await f.prisma.salesJourney.findMany();
  assert.equal(await f.prisma.salesJourney.count(), 1);
  const purchases = await f.prisma.salesJourneyPurchase.findMany({ orderBy: { orderId: "asc" } });
  assert.deepEqual(purchases.map(p => [p.journeyId, p.orderId]), [[journey.id, "order-a"], [journey.id, "order-b"]]);
});

test("foreign, conflicting, unconfirmed and forged refund notifications create no sale until the local approval", async t => {
  const f = await setup(t);
  await f.completed({ external_order_id: "external-a" }, "store-b");
  await f.completed({ external_order_id: "external-a", session_id: "unknown" });
  await f.sql.query("UPDATE payment_intents SET status='pending'");
  await f.completed({ external_order_id: "external-a" });
  await f.changed("refunded");
  await f.project();
  assert.equal(await f.prisma.salesJourneyPurchase.count(), 0);
  await f.sql.query("UPDATE payment_intents SET status='approved'");
  await f.changed("approved");
  await f.changed("refunded");
  await f.project();
  assert.equal(await f.prisma.salesJourneyPurchase.count(), 1);
  assert.equal(await f.prisma.salesJourneyEvent.count({ where: { stage: "refund_confirmed" } }), 0);
});

test("refund refresh uses completed amounts and never moves the original payment or creates a conversion", async t => {
  const f = await setup(t);
  await f.repo.mutate(merchantId, [], state => {
    state.campaigns.A = { id: "A", createdByAgent: true, createdAt: "2026-05-01T00:00:00Z" } as never;
    return { result: null };
  });
  await f.bridge.drain();
  await f.project();
  const read = async () => (await f.repo.read(merchantId)).purchases?.["order-a"];
  assert.equal((await read())?.netRevenueCents, 12000);
  await f.sql.query(`INSERT INTO returns VALUES('return-a','store-a','external-a');
    INSERT INTO return_refunds VALUES('return-a',2000,'COMPLETED'),('return-a',5000,'PENDING');
    UPDATE payment_intents SET status_history='[]'`);
  await f.bridge.drain();
  await f.bridge.drain();
  assert.equal((await read())?.netRevenueCents, 10000);
  assert.equal((await read())?.fact.paidAt, approved);
  await f.sql.query("UPDATE payment_intents SET status='refunded'");
  await f.changed("refunded");
  await f.bridge.drain();
  await f.project();
  assert.equal((await read())?.netRevenueCents, 0);
  const events = await f.prisma.salesJourneyEvent.findMany({ where: { orderId: "order-a" }, orderBy: { sequence: "asc" } });
  assert.deepEqual(events.map(e => e.stage), ["payment_confirmed", "refund_confirmed", "refund_confirmed"]);
  assert.equal(await f.prisma.salesJourneyPurchase.count(), 1);
  const journey = await f.prisma.salesJourney.findFirstOrThrow();
  assert.equal(journey.paymentConfirmedAt?.toISOString(), approved);
  assert.equal(journey.lastActivityAt.toISOString(), approved);
});

test("failed durable notification rolls payment evidence back so the same delivery can be retried", async t => {
  const f = await setup(t);
  await f.sql.query("ALTER TABLE outbox_messages RENAME TO unavailable_outbox");
  await assert.rejects(f.completed({ external_order_id: "external-a" }));
  assert.equal(await f.prisma.salesJourneyEvent.count({ where: { stage: "payment_confirmed" } }), 0);
  await f.sql.query("ALTER TABLE unavailable_outbox RENAME TO outbox_messages");
  await f.completed({ external_order_id: "external-a" });
  await f.project();
  assert.equal(await f.prisma.salesJourneyPurchase.count(), 1);
});
