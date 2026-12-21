import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { InMemoryDomainEventBus } from "../../../../shared/events/in-memory-domain-event-bus.js";
import { checkoutSession, testCart } from "../../__tests__/checkout-test-fixtures.js";
import { journeyDatabase } from "../../__tests__/journey-database.js";
import { appendJourneyEvent } from "../../application/services/journey-event-writer.js";
import { JourneyProjector } from "../jobs/journey-projector.js";
import { PrismaCheckoutRepository } from "./prisma-checkout.repository.js";

const merchantId = "store-a", sessionId = "checkout-a", cartRef = "buyer-session";
const entry = new Date("2026-04-30T23:59:00Z");
const session = checkoutSession({ merchantId, sessionId, cart: testCart({ source: "storefront", cart_ref: cartRef }) });

async function setup(t: TestContext) {
  const { prisma, sql } = await journeyDatabase(t);
  const repo = new PrismaCheckoutRepository(prisma);
  const projector = new JourneyProjector(prisma, new InMemoryDomainEventBus());
  const start = (serverChannel: "storefront" | "whatsapp") => repo.createSessionIfAbsent(session, { serverChannel });
  const select = (method: string) => repo.recordEvent(merchantId, sessionId, "payment_method_selected", { method });
  return { prisma, sql, repo, start, select, project: () => projector.apply(merchantId) };
}

for (const channel of ["storefront", "whatsapp"] as const) {
  test("WhatsApp entry, " + channel + " checkout and two payment selections form one observed journey", async t => {
    const f = await setup(t);
    await f.prisma.$transaction(tx => appendJourneyEvent(tx, { merchantId, channel: "whatsapp",
      sourceKey: "inbound", occurredAt: entry, stage: "entry", session: {
        merchantId, sessionKind: "conversation", sessionId: cartRef, revision: 0,
        serverParent: { merchantId, sessionKind: "cart", sessionId: cartRef, revision: 0 } } }));
    await f.start(channel);
    await f.start(channel);
    await f.select("pix");
    await f.select("credit_card");
    await f.project();
    const events = await f.prisma.salesJourneyEvent.findMany({ orderBy: { sequence: "asc" } });
    assert.deepEqual(events.map(e => e.stage), ["entry", "checkout_started", "payment_selected"]);
    assert.equal(events[1].channel, channel);
    assert.equal(events[1].parentSessionId, cartRef);
    const first = await f.prisma.checkoutEvent.findFirstOrThrow({ orderBy: { occurredAt: "asc" } });
    const rows = await f.prisma.salesJourney.findMany({ include: { bindings: true } });
    assert.equal(rows.length, 1);
    const [row] = rows;
    assert.deepEqual([row.entryChannel, row.enteredAt, row.productViewedAt, row.cartAddedAt, row.checkoutStartedAt,
      row.paymentSelectedAt, row.paymentConfirmedAt], ["whatsapp", entry, null, null, new Date(session.createdAt), first.occurredAt, null]);
    assert.deepEqual(row.bindings.map(b => b.sessionKind).sort(), ["cart", "checkout", "conversation"]);
  });
}

test("a pre-existing checkout with only selection evidence does not gain earlier stages or a channel", async t => {
  const f = await setup(t);
  await f.prisma.checkoutSession.create({ data: { merchantId, sessionId, globalUserId: "buyer", conversationId: "opaque",
    cart: { source: "checkout", cart_ref: "untrusted", items: [] }, createdAt: entry, updatedAt: entry } });
  await f.select("boleto");
  await f.project();
  const row = await f.prisma.salesJourney.findFirstOrThrow({ include: { bindings: true } });
  assert.ok(row.paymentSelectedAt);
  assert.deepEqual([row.entryChannel, row.checkoutStartedAt, row.cartAddedAt, row.productViewedAt], [null, null, null, null]);
  assert.deepEqual(row.bindings.map(b => b.sessionId), [sessionId]);
});

test("checkout creation and payment selection share their respective transaction with journey evidence", async t => {
  const f = await setup(t);
  await f.sql.query("ALTER TABLE sales_journey_events ADD CONSTRAINT fail_stage CHECK (stage <> 'checkout_started')");
  await assert.rejects(f.start("whatsapp"), /fail_stage/);
  assert.equal(await f.prisma.checkoutSession.count(), 0);
  await f.sql.query("ALTER TABLE sales_journey_events DROP CONSTRAINT fail_stage, ADD CONSTRAINT fail_method CHECK (stage <> 'payment_selected')");
  await f.start("storefront");
  await assert.rejects(f.select("pix"), /fail_method/);
  assert.equal(await f.prisma.checkoutEvent.count(), 0);
  assert.equal(await f.prisma.salesJourneyEvent.count(), 1);
  assert.equal(await f.prisma.outboxMessage.count(), 1);
});
