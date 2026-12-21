import test from "node:test";
import assert from "node:assert/strict";
import { conversionSession } from "./conversion-session.js";
import { ConversionEventsService } from "../application/services/conversion-events.service.js";
import { PrismaAnalyticsRepository } from "../../store-analytics/infrastructure/repositories/prisma-analytics.repository.js";

const range = { from: new Date("2026-10-01"), to: new Date("2026-11-01") };
const date = new Date("2026-10-15");
test("T37-C51-channel and tenant isolate starts", async (t) => {
  const { db, scope } = await conversionSession(t);
  const other = await conversionSession(t);
  const events = new ConversionEventsService(db);
  for (const s of [scope, other.scope])
    await events.record(
      s,
      "conversion_started",
      { channel: "whatsapp", strategy: "ticket", stage: "cart" },
      date
    );
  const repo = new PrismaAnalyticsRepository(db);
  assert.deepEqual(
    (
      await repo.conversion(scope.merchantId, { ...range, channel: "whatsapp" })
    ).map((s) => s.sessionId),
    [scope.sessionId]
  );
  assert.deepEqual(
    await repo.conversion(scope.merchantId, {
      ...range,
      channel: "storefront",
    }),
    []
  );
});
test("T37-C54-intersect period and historical exposure dimensions without duplicating orders", async (t) => {
  const { db, scope } = await conversionSession(t);
  const events = new ConversionEventsService(db);
  const start = {
    channel: "storefront",
    strategy: "balanced",
    stage: "cart",
  } as const;
  await events.record(scope, "conversion_started", start, date);
  for (const letter of ["a", "b"])
    await events.record(
      scope,
      "conversion_exposed",
      {
        ...start,
        strategy: "ticket",
        feature: "coupon",
        offerId: letter.repeat(64),
      },
      date
    );
  const order = await db.completedOrder.create({
    data: {
      ...scope,
      externalOrderId: "x",
      orderTotal: 10,
      currency: "BRL",
      completedAt: date,
    },
  });
  await events.record(
    scope,
    "conversion_paid",
    { ...start, stage: "completed", paidCents: 1000, orderId: order.id },
    date
  );
  const query = {
    ...range,
    channel: "storefront",
    strategy: "ticket",
    feature: "coupon",
  } as const;
  const repo = new PrismaAnalyticsRepository(db);
  const rows = await repo.conversion(scope.merchantId, query);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].orders.length, 1);
  assert.equal(rows[0].exposed.length, 2);
  for (const change of [
    { feature: "shipping" },
    { strategy: "balanced" },
    { channel: "whatsapp" },
    { to: date },
  ] as const)
    assert.deepEqual(
      await repo.conversion(scope.merchantId, { ...query, ...change }),
      []
    );
});

test("T37-C54-enabled coupon cannot attribute a later strategy's exposure to the start", async t => {
  const { db, scope } = await conversionSession(t);
  const events = new ConversionEventsService(db);
  const start = { channel: "storefront", strategy: "balanced", stage: "cart" } as const;
  await events.record(scope, "conversion_started", { ...start, features: ["coupon"] }, date);
  const offer = { ...start, strategy: "ticket", feature: "coupon", offerId: "e".repeat(64) } as const;
  await events.record(scope, "conversion_exposed", offer, date);
  await events.record(scope, "conversion_accepted", offer, date);
  const order = await db.completedOrder.create({
    data: { ...scope, externalOrderId: "changed", orderTotal: 40, currency: "BRL", completedAt: date },
  });
  await events.record(scope, "conversion_paid",
    { ...start, stage: "completed", paidCents: 4000, orderId: order.id }, date);
  const repo = new PrismaAnalyticsRepository(db);
  const query = { ...range, channel: "storefront", feature: "coupon" } as const;
  assert.deepEqual(await repo.conversion(scope.merchantId, { ...query, strategy: "balanced" }), []);
  const rows = await repo.conversion(scope.merchantId, { ...query, strategy: "ticket" });
  assert.deepEqual(rows.flatMap(row => row.orders.map(o => o.paidCents)), [4000]);
});
