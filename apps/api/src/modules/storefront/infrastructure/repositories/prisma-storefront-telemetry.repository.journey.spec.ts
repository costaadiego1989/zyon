import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { InMemoryDomainEventBus } from "../../../../shared/events/in-memory-domain-event-bus.js";
import { journeyDatabase } from "../../../checkout/__tests__/journey-database.js";
import { JourneyProjector } from "../../../checkout/infrastructure/jobs/journey-projector.js";
import { PrismaStorefrontTelemetryRepository } from "./prisma-storefront-telemetry.repository.js";

const merchantId = "store-a";
const conversationId = "session-a";

async function setup(t: TestContext) {
  const { prisma, sql } = await journeyDatabase(t);
  const repo = new PrismaStorefrontTelemetryRepository(prisma, {
    getOrCreate: async () => ({ id: "cart", merchantId, sessionId: conversationId, items: [],
      total: 0, discount: 0, freeShipping: false, couponCode: null }),
  } as never);
  const projector = new JourneyProjector(prisma, new InMemoryDomainEventBus());
  const record = (event: string, configId?: string) => repo.recordEvent({
    merchantId, conversationId, event, metadata: { source: "whatsapp", adId: "untrusted" },
  }, configId ? { configId } : undefined);
  return { prisma, sql, repo, record, project: () => projector.apply(merchantId) };
}

test("reopening the authorized storefront session preserves the first observed entry and its channel", async t => {
  const f = await setup(t);
  await f.record("conversation_started");
  await f.project();
  const first = await f.prisma.salesJourney.findFirstOrThrow();
  await f.record("conversation_started");
  await f.project();
  const rows = await f.prisma.salesJourney.findMany({ include: { bindings: true } });
  assert.equal(rows.length, 1);
  const [row] = rows;
  assert.deepEqual([row.id, row.enteredAt, row.entryChannel, row.entryAdId, row.cartAddedAt],
    [first.id, first.enteredAt, "storefront", null, null]);
  assert.ok(row.bindings.some(b => b.sessionId === conversationId && b.sessionKind === "cart"));
  assert.equal(await f.prisma.salesJourneyEvent.count({ where: { stage: "entry" } }), 1);
});

test("a product view and rejected add cannot assert a cart change, checkout, payment or ad", async t => {
  const f = await setup(t);
  await f.record("conversation_started");
  for (const event of ["product_viewed", "product_viewed", "add_to_cart", "cart_viewed", "payment_method_selected"]) {
    await f.record(event);
  }
  await f.project();
  const [row] = await f.prisma.salesJourney.findMany();
  const view = await f.prisma.checkoutEvent.findFirstOrThrow({ where: { eventName: "product_viewed" } });
  assert.deepEqual(row.productViewedAt, view.occurredAt);
  assert.deepEqual([row.cartAddedAt, row.checkoutStartedAt, row.paymentSelectedAt, row.entryAdId], [null, null, null, null]);
  assert.deepEqual((await f.prisma.salesJourneyEvent.findMany({ orderBy: { sequence: "asc" } })).map(e => e.stage),
    ["entry", "product_viewed"]);
});

test("a verified WhatsApp cart refresh does not start a storefront visit or an inferred checkout", async t => {
  const f = await setup(t);
  await f.record("cart_viewed", "config");
  await f.project();
  assert.equal(await f.prisma.salesJourney.count(), 0);
  assert.equal(await f.prisma.salesJourneyEvent.count(), 0);
  await f.record("product_viewed", "config");
  await f.project();
  const item = await f.prisma.salesJourney.findFirstOrThrow();
  assert.equal(item.entryChannel, "whatsapp");
  assert.ok(item.productViewedAt);
  assert.equal(item.checkoutStartedAt, null);
});

test("a rejected source event rolls back the product view and recovery session together", async t => {
  const f = await setup(t);
  await f.sql.query("ALTER TABLE sales_journey_events ADD CONSTRAINT fail_product CHECK(stage <> 'product_viewed')");
  await assert.rejects(f.record("product_viewed"), /fail_product/);
  assert.equal(await f.prisma.checkoutEvent.count(), 0);
  assert.equal(await f.prisma.checkoutSession.count(), 0);
  assert.equal(await f.prisma.outboxMessage.count(), 0);
});
