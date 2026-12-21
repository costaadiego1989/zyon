import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { InMemoryDomainEventBus } from "../../../../shared/events/in-memory-domain-event-bus.js";
import { journeyDatabase } from "../../__tests__/journey-database.js";
import { appendJourneyEvent, type JourneyEvidence } from "../../application/services/journey-event-writer.js";
import { JourneyProjector } from "./journey-projector.js";
import { JourneyRetention } from "./journey-retention.js";

const merchantId = "store-a";
const now = new Date("2026-12-21T00:00:00.000Z");
const conversation = { merchantId, sessionKind: "conversation", sessionId: "private-session", revision: 0 } as const;
const entry: JourneyEvidence = {
  merchantId, sourceKey: "private-click", stage: "entry", channel: "whatsapp", occurredAt: now, session: conversation
};

async function setup(t: TestContext) {
  const { prisma: db, sql } = await journeyDatabase(t);
  const append = (event: JourneyEvidence) => db.$transaction(tx => appendJourneyEvent(tx, event));
  const projector = new JourneyProjector(db, new InMemoryDomainEventBus());
  const retention = new JourneyRetention(db);
  return { db, sql, append, projector, retention };
}

test("Zyon_SAFE_09", async t => {
  const { db, append, projector, retention } = await setup(t);
  const other = "store-b";
  await append(entry);
  await append({ ...entry, merchantId: other, session: { ...conversation, merchantId: other } });
  await projector.apply(merchantId);
  await projector.apply(other);
  const before = await db.salesJourney.findFirstOrThrow({ where: { merchantId: other } });
  const report = await retention.forget(conversation);
  assert.deepEqual(report, { removed: 1 });
  await append(entry);
  await append({ ...entry, sourceKey: "private-click-late" });
  await projector.apply(merchantId);
  assert.deepEqual(await db.salesJourney.findMany(), [before]);
  assert.equal(await db.salesJourneyBinding.count({ where: { merchantId } }), 0);
  assert.equal(await db.salesJourneyEvent.count({ where: { merchantId } }), 0);
  const exclusions = await db.salesJourneyExclusion.findMany({ where: { merchantId } });
  assert.equal(exclusions.length, 1);
  assert.doesNotMatch(JSON.stringify([report, exclusions, await db.outboxMessage.findMany()]), /private-session|private-click/);
});

test("deleting an authenticated conversation removes its entry and requeues only independent remaining facts", async t => {
  const { db, sql, append, projector } = await setup(t);
  await sql.query("INSERT INTO whatsapp_sessions (id,merchant_id) VALUES ('private-session','store-a')");
  await append(entry);
  const checkout = { merchantId, sessionKind: "checkout", sessionId: "checkout-1", revision: 0 } as const;
  const paidAt = new Date(now.getTime() + 1000);
  const payment: JourneyEvidence = { ...entry, sourceKey: "paid", session: { ...checkout, serverParent: conversation },
    stage: "payment_confirmed", orderId: "paid-1", channel: "storefront", occurredAt: paidAt };
  await append(payment);
  await projector.apply(merchantId);
  await db.outboxMessage.updateMany({ data: { status: "delivered" } });
  await sql.query("DELETE FROM whatsapp_sessions WHERE id='private-session' AND merchant_id='store-a'");
  assert.equal(await db.salesJourney.count({ where: { entryChannel: "whatsapp" } }), 0);
  assert.equal(await db.outboxMessage.count({ where: { status: "pending" } }), 1);
  await append(entry);
  await append(payment);
  await projector.apply(merchantId);
  const [journey] = await db.salesJourney.findMany({ include: { bindings: true, purchases: true } });
  assert.equal(await db.salesJourney.count(), 1);
  assert.equal(journey.entryChannel, "storefront");
  assert.deepEqual(journey.enteredAt, paidAt);
  assert.deepEqual(journey.bindings.map(row => [row.sessionId, row.parentSessionId]), [["checkout-1", null]]);
  assert.deepEqual(journey.purchases.map(row => row.orderId), ["paid-1"]);
  assert.equal(await db.salesJourneyEvent.count({ where: { parentSessionId: conversation.sessionId } }), 0);
});

test("expiration respects the exact cutoff and the session revision, including events still awaiting projection", async t => {
  const { db, append, projector, retention } = await setup(t);
  const current = { ...conversation, revision: 1 };
  await append({ ...entry, expiresAt: now });
  await append({ ...entry, sourceKey: "next", session: current, expiresAt: new Date(now.getTime() + 1) });
  assert.deepEqual(await retention.expire(now), { removed: 1 });
  await projector.apply(merchantId);
  assert.deepEqual((await db.salesJourneyBinding.findMany()).map(row => row.revision), [1]);
  assert.deepEqual(await retention.expire(now), { removed: 0 });
  assert.deepEqual(await retention.expire(new Date(now.getTime() + 1)), { removed: 1 });
  assert.equal(await db.salesJourney.count(), 0);
});

test("an aborted source deletion rolls back the exclusions and the journey purge together", async t => {
  const { db, sql, append, projector, retention } = await setup(t);
  const cart = { merchantId, sessionKind: "cart", sessionId: "cart", revision: 0 } as const;
  await sql.query("INSERT INTO storefront_carts(id,merchant_id,session_id,expires_at) VALUES ('c','store-a','cart','2026-12-21')");
  await append({ ...entry, session: cart });
  await projector.apply(merchantId);
  await sql.query("BEGIN; DELETE FROM storefront_carts WHERE id='c'; ROLLBACK");
  assert.equal(await db.salesJourney.count(), 1);
  assert.equal(await db.salesJourneyExclusion.count(), 0);
  assert.deepEqual(await retention.expire(now), { removed: 1 });
  assert.equal(await db.salesJourney.count(), 0);
  assert.equal(await db.salesJourneyEvent.count(), 0);
});

test("an expired cart that exists only as parent cannot join a checkout on replay", async t => {
  const { db, sql, append, projector, retention } = await setup(t);
  const cart = { merchantId, sessionKind: "cart", sessionId: "parent", revision: 0 } as const;
  await sql.query("INSERT INTO storefront_carts(id,merchant_id,session_id,expires_at) VALUES ('c','store-a','parent','2026-12-21')");
  await append({ ...entry, session: { merchantId, sessionKind: "checkout", sessionId: "child", revision: 0, serverParent: cart } });
  assert.deepEqual(await retention.expire(now), { removed: 1 });
  await projector.apply(merchantId);
  const rows = await db.salesJourneyBinding.findMany();
  assert.deepEqual(rows.map(row => [row.sessionId, row.parentSessionId]), [["child", null]]);
});
