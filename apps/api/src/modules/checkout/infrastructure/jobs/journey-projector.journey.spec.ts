import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { InMemoryDomainEventBus } from "../../../../shared/events/in-memory-domain-event-bus.js";
import { journeyDatabase } from "../../__tests__/journey-database.js";
import { appendJourneyEvent, type JourneyEvidence } from "../../application/services/journey-event-writer.js";
import { JourneyProjector } from "./journey-projector.js";

const merchantId = "store-a";
const conversation = { merchantId, sessionKind: "conversation", sessionId: "wa", revision: 0 } as const;
const checkout = { merchantId, sessionKind: "checkout", sessionId: "checkout", revision: 0 } as const;
const enteredAt = new Date("2026-12-21T00:00:00.000Z");
const checkoutAt = new Date("2026-12-21T00:10:00.000Z");
const paidAt = new Date("2026-12-21T00:20:00.000Z");
const entry: JourneyEvidence = { merchantId, sourceKey: "conversation", occurredAt: enteredAt,
  session: conversation, channel: "whatsapp", stage: "entry" };
const paid: JourneyEvidence = { merchantId, sourceKey: "payment", occurredAt: paidAt,
  session: checkout, channel: "storefront", stage: "payment_confirmed", orderId: "order-1" };

async function setup(t: TestContext) {
  const { prisma, sql } = await journeyDatabase(t);
  const bus = new InMemoryDomainEventBus();
  const projector = new JourneyProjector(prisma, bus);
  projector.onModuleInit();
  const append = (event: JourneyEvidence) => prisma.$transaction(tx => appendJourneyEvent(tx, event));
  const dispatch = async () => {
    const envelope = await prisma.outboxMessage.findFirstOrThrow({ where: { merchantId }, orderBy: { createdAt: "desc" } });
    await bus.publish(envelope);
  };
  return { db: prisma, sql, append, dispatch };
}

test("Zyon_FUN_04", async t => {
  const { db, append, dispatch } = await setup(t);
  await append(paid);
  await append(entry);
  await dispatch();
  assert.equal(await db.salesJourney.count(), 2);
  await append({ ...entry, occurredAt: checkoutAt, sourceKey: "handoff", channel: "storefront",
    stage: "checkout_started", session: { ...checkout, serverParent: conversation } });
  await Promise.all([dispatch(), dispatch()]);
  const rows = await db.salesJourney.findMany({ include: { bindings: true, purchases: true } });
  assert.equal(rows.length, 1);
  const [row] = rows;
  assert.equal(row.merchantId, merchantId);
  assert.equal(row.entryChannel, "whatsapp");
  assert.deepEqual([row.enteredAt, row.checkoutStartedAt, row.paymentConfirmedAt, row.lastActivityAt],
    [enteredAt, checkoutAt, paidAt, paidAt]);
  assert.deepEqual(row.bindings.map(item => item.sessionId).sort(), ["checkout", "wa"]);
  assert.deepEqual(row.purchases.map(item => [item.orderId, item.paidAt]), [["order-1", paidAt]]);
});

test("Zyon_FUN_08", async t => {
  const { db, append, dispatch } = await setup(t);
  await append({ ...paid, channel: null });
  await dispatch();
  const row = await db.salesJourney.findFirstOrThrow();
  assert.deepEqual([row.entryChannel, row.productViewedAt, row.cartAddedAt, row.checkoutStartedAt, row.paymentSelectedAt],
    [null, null, null, null, null]);
  assert.deepEqual(row.paymentConfirmedAt, paidAt);
  assert.deepEqual(row.enteredAt, paidAt);
});

test("a failed batch rolls back the projection, all acknowledgements and its checkpoint before retry", async t => {
  const { db, sql, append, dispatch } = await setup(t);
  await append(entry);
  await dispatch();
  const previous = await db.salesJourneyProgress.findUniqueOrThrow({ where: { merchantId } });
  await append({ ...entry, occurredAt: checkoutAt, stage: "product_viewed", sourceKey: "product" });
  await append(paid);
  await sql.query("ALTER TABLE sales_journey_purchases ADD CONSTRAINT fail_sale CHECK (order_id <> 'order-1')");
  await assert.rejects(dispatch(), /fail_sale/);
  assert.equal(await db.salesJourneyEvent.count({ where: { appliedAt: null } }), 2);
  assert.deepEqual(await db.salesJourneyProgress.findUnique({ where: { merchantId } }), previous);
  assert.equal((await db.salesJourney.findFirstOrThrow()).productViewedAt, null);
  assert.equal(await db.salesJourney.count(), 1);
  await sql.query("ALTER TABLE sales_journey_purchases DROP CONSTRAINT fail_sale");
  await dispatch();
  const checkpoint = await db.salesJourneyProgress.findUniqueOrThrow({ where: { merchantId } });
  const last = await db.salesJourneyEvent.findFirstOrThrow({ orderBy: { sequence: "desc" } });
  assert.equal(checkpoint.sequence, last.sequence);
  assert.ok(checkpoint.processedAt > previous.processedAt);
  assert.equal(await db.salesJourneyEvent.count({ where: { appliedAt: null } }), 0);
  assert.deepEqual((await db.salesJourney.findFirstOrThrow({ where: { entryChannel: "whatsapp" } })).productViewedAt, checkoutAt);
  await dispatch();
  assert.deepEqual(await db.salesJourneyProgress.findUnique({ where: { merchantId } }), checkpoint);
  assert.equal(await db.salesJourneyPurchase.count(), 1);
  assert.equal(await db.salesJourney.count(), 2);
});

test("observed stages and two canonical orders survive repeated delivery within one store only", async t => {
  const { db, append, dispatch } = await setup(t);
  const other = "store-b";
  await append({ ...entry, merchantId: other, session: { ...conversation, merchantId: other } });
  await append({ ...paid, session: { ...checkout, serverParent: conversation } });
  await append(entry);
  await append({ ...entry, stage: "cart_added", sourceKey: "cart", occurredAt: checkoutAt });
  await append({ ...entry, stage: "payment_selected", sourceKey: "method", occurredAt: checkoutAt });
  await append({ ...paid, sourceKey: "retry" });
  await append({ ...paid, sourceKey: "second", orderId: "order-2" });
  await dispatch();
  const [row] = await db.salesJourney.findMany({ include: { purchases: true } });
  assert.equal(await db.salesJourney.count(), 1);
  assert.deepEqual([row.entryChannel, row.enteredAt, row.cartAddedAt, row.paymentSelectedAt],
    ["whatsapp", enteredAt, checkoutAt, checkoutAt]);
  assert.deepEqual(row.purchases.map(order => order.orderId).sort(), ["order-1", "order-2"]);
  assert.equal(await db.salesJourneyEvent.count({ where: { merchantId: other, appliedAt: null } }), 1);
  assert.equal(await db.salesJourneyProgress.count({ where: { merchantId: other } }), 0);
});

test("one canonical payment replayed against another unbound session cannot produce a second conversion", async t => {
  const { db, append, dispatch } = await setup(t);
  await append(paid);
  await append({ ...paid, sourceKey: "external-order", session: { ...checkout, sessionId: "not-bound" } });
  await dispatch();
  assert.equal(await db.salesJourneyPurchase.count(), 1);
  assert.equal(await db.salesJourney.count({ where: { paymentConfirmedAt: { not: null } } }), 1);
  assert.deepEqual((await db.salesJourneyBinding.findMany()).map(item => item.sessionId), ["checkout"]);
});
