import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { journeyFunnelDatabase } from "../../__tests__/journey-funnel-database.js";
import { GetSalesJourneyFunnelUseCase } from "./get-sales-journey-funnel.use-case.js";

const merchantId = "store-a";
const now = new Date("2026-12-21T16:00:00Z");
const enteredAt = new Date("2026-12-21T12:00:00Z");
const base = { merchantId, enteredAt, entrySequence: 1n, lastActivityAt: enteredAt, processedAt: now };
const ad = { entryCampaignId: "campaign", entryAdId: "101", entryChannel: "whatsapp" };
const filters = { channel: "whatsapp", campaignId: "campaign", adId: "101" } as const;

async function setup(t: TestContext) {
  const db = await journeyFunnelDatabase(t);
  const service = new GetSalesJourneyFunnelUseCase(db.prisma);
  const read = (options: Parameters<typeof service.execute>[1] = {}) => service.execute(merchantId, options, true, now);
  return { ...db, read, service };
}

test("Zyon_FUN_06", async t => {
  const { prisma, read } = await setup(t);
  await prisma.salesJourney.createMany({ data: [
    { ...base, id: "wa", ...ad },
    { ...base, id: "sf", entryChannel: "storefront" },
    { ...base, id: "chk_legacy" },
    { ...base, id: "wa", ...ad, merchantId: "store-b" },
  ] });
  const all = await read();
  assert.equal(all.totalJourneys, 3);
  assert.deepEqual(all.channels, { storefront: 1, whatsapp: 1, unknown: 1 });
  assert.equal((await read({ channel: "storefront" })).totalJourneys, 1);
  assert.equal((await read({ channel: "whatsapp" })).totalJourneys, 1);
  assert.equal(all.unknownChannelLabel, "Canal não identificado");
});

test("Zyon_FUN_07", async t => {
  const { prisma, read } = await setup(t);
  await prisma.salesJourney.createMany({ data: [
    { ...base, id: "skip", ...ad, checkoutStartedAt: enteredAt, paymentConfirmedAt: enteredAt },
    { ...base, id: "cart", ...ad, productViewedAt: enteredAt, cartAddedAt: enteredAt },
    { ...base, id: "reverse", ...ad, cartAddedAt: enteredAt, productViewedAt: now, paymentSelectedAt: now },
  ] });
  await prisma.salesJourneyPurchase.createMany({ data: ["one","two"].map(orderId => ({
    merchantId, journeyId: "skip", orderId, paidAt: enteredAt, frozenAt: null,
  })) });
  const result = await read(filters);
  assert.deepEqual(result.steps.map(step => [step.name, step.count]), [
    ["entry", 3], ["product_viewed", 2], ["cart_added", 2], ["checkout_started", 1],
    ["payment_selected", 1], ["payment_confirmed", 1],
  ]);
  assert.equal(result.transitions[1].rate, 50);
  assert.equal(result.transitions[2].rate, 0);
  assert.equal(result.paidOrders, 2);
  assert.equal(result.convertedJourneys, 1);
  assert.equal(result.checkout.totalJourneys, 1);
  assert.equal(result.checkout.steps.find(s => s.name === "payment_selected")?.count, 0);
  assert.equal(result.checkout.steps.find(s => s.name === "payment_confirmed")?.count, 1);
  assert.equal(result.checkout.transitions.at(-1)?.rate, null);
});

test("Zyon_FUN_09", async t => {
  const { prisma, sql, read } = await setup(t);
  const carts = ["ready", "low", "empty", "recent", "paid", "cleared", "attempt", "partial", "stale", "pending"];
  for (const id of carts) {
    const updatedAt = id === "recent" ? now : enteredAt;
    await prisma.salesJourney.create({ data: {
      ...base, ...ad, id, cartAddedAt: enteredAt, bindings: { create: { sessionKind: "cart", sessionId: id } },
    } });
    await prisma.checkoutSession.create({ data: { merchantId, sessionId: id, globalUserId: id, conversationId: id,
      cart: { items: [{ quantity: 1 }] }, triggerAgent: true, abandonmentScore: id === "low" ? 0.54 : 0.55,
      createdAt: enteredAt, updatedAt, events: { create: { eventName: "cart_viewed", occurredAt: enteredAt } },
    } });
    const stage = id === "cleared" ? "cart_cleared" : id === "partial" ? "cart_removed" : "cart_added";
    await prisma.salesJourneyEvent.create({ data: { merchantId, eventId: id, sessionId: id, sessionKind: "cart", stage, occurredAt: enteredAt } });
    if (["ready", "empty", "stale", "pending"].includes(id)) {
      await prisma.storefrontCart.create({ data: { merchantId, sessionId: id, items: id === "empty" ? [] : [{ quantity: 1 }],
        updatedAt: enteredAt, expiresAt: id === "stale" ? enteredAt : new Date(now.getTime() + 1) } });
    }
  }
  await sql.query(`INSERT INTO payment_intents VALUES ('store-a','paid','approved'), ('store-b','ready','approved');
    INSERT INTO recovery_attempts VALUES ('store-a','attempt');
    INSERT INTO whatsapp_sessions(id,merchant_id,checkout_session_id,status,last_activity_at,device_id,buyer_phone)
    VALUES('w','store-a','pending','active','2026-12-21 15:59:30','META_CLOUD:test','0')`);
  const result = await read(filters);
  assert.equal(result.abandonment.inferredExits, 10);
  assert.equal(result.abandonment.recoverableCarts, 2);
  await prisma.storefrontCart.updateMany({ where: { sessionId: "ready" }, data: { items: [] } });
  assert.equal((await read(filters)).abandonment.recoverableCarts, 1);
});

test("breakdown, checkout, registration and previous period use the same verified entry scope", async t => {
  const { prisma, read } = await setup(t);
  const previous = new Date("2026-12-20T13:00:00Z");
  await prisma.salesJourney.createMany({ data: [
    { ...base, id: "prior", ...ad, enteredAt: previous },
    { ...base, id: "prior-other", ...ad, enteredAt: previous, entryAdId: "102" },
    { ...base, id: "other-channel", ...ad, entryChannel: "storefront" },
    { ...base, id: "other-ad", ...ad, entryAdId: "102", paymentSelectedAt: now },
    { ...base, id: "only-campaign", ...ad, entryAdId: null },
    { ...base, id: "unknown-dimensions", ...ad },
  ] });
  await prisma.salesJourney.create({ data: { ...base, ...ad, id: "matched", checkoutStartedAt: enteredAt,
    bindings: { create: { sessionKind: "checkout", sessionId: "checkout" } } } });
  await prisma.checkoutSession.create({ data: { merchantId, sessionId: "checkout", globalUserId: "buyer",
    conversationId: "session", cart: {}, createdAt: enteredAt, updatedAt: enteredAt,
    events: { create: [
      { eventName: "auth_registration_completed", occurredAt: enteredAt },
      { eventName: "shipping_option_selected", occurredAt: enteredAt, metadata: { device: "mobile", payment_method: "card" } },
    ] } } });
  const opts = { ...filters, from: "2026-12-21", to: "2026-12-21", compare: true };
  const result = await read({ ...opts, breakdown: "device" });
  assert.equal(result.totalJourneys, 2);
  assert.equal(result.previous?.totalJourneys, 1);
  assert.equal(result.checkout.steps.find(s => s.name === "shipping_calculated")?.count, 1);
  assert.equal(result.registrations, 1);
  assert.equal(result.registrationPercent, 50);
  assert.equal(result.breakdowns?.mobile.totalJourneys, 1);
  assert.equal(result.breakdowns?.unknown.totalJourneys, 1);
  assert.equal(result.breakdowns?.mobile.steps.find(s => s.name === "payment_selected")?.count, 0);
  assert.equal((await read({ ...opts, breakdown: "payment_method" })).breakdowns?.credit_card.totalJourneys, 1);
  assert.equal((await read({ ...opts, breakdown: "buyer_type" })).breakdowns?.new.totalJourneys, 1);
  assert.equal((await read({ ...opts, adId: undefined })).totalJourneys, 4);
  assert.ok(result.origins?.some(origin => origin.campaignId === "campaign" && origin.adId === null));
});

test("empty cohort has no rate, unavailable reads propagate, and other merchants cannot supply filters", async t => {
  const { prisma, sql, read, service } = await setup(t);
  await prisma.salesJourney.create({ data: { ...base, ...ad, merchantId: "store-b", id: "other" } });
  const result = await read();
  assert.equal(result.conversionPercent, null);
  assert.equal(result.registrationPercent, null);
  assert.equal(result.processedAt, null);
  await assert.rejects(read(filters), /journey_origin/);
  await assert.rejects(service.execute(merchantId, filters, false, now), /journey_media/);
  await assert.rejects(read({ from: "invalid", to: "2026-12-20" }), /range_invalid/);
  await sql.query("ALTER TABLE sales_journey_progress RENAME TO unavailable");
  await assert.rejects(read(), /sales_journey_progress/);
});

test("live ads and checkout evidence stay bound to the entry merchant and the previous buyer", async t => {
  const { prisma, read } = await setup(t);
  await prisma.salesJourney.create({ data: { ...base, ...ad, id: "new", entryTouchId: "secret-touch",
    bindings: { create: { sessionKind: "checkout", sessionId: "new" } },
    checkoutStartedAt: enteredAt, paymentSelectedAt: now } });
  for (const store of [merchantId, "store-b"]) {
    const adName = store === merchantId ? "Entry A" : "Wrong shop";
    await prisma.salesJourneyEvent.create({ data: { merchantId: store, eventId: "entry", occurredAt: enteredAt,
      stage: "ad_referral", sessionKind: "conversation", sessionId: "new", adStatus: "verified",
      adOrigin: { touchId: "secret-touch", campaignId: "campaign", adId: "101", campaignName: "Launch", adName } } });
  }
  const buyer = { merchantId, globalUserId: "buyer", conversationId: "session", cart: {}, updatedAt: now };
  await prisma.checkoutSession.createMany({ data: [
    { ...buyer, sessionId: "new", createdAt: enteredAt, paymentMethod: "pix" },
    { ...buyer, sessionId: "prior", createdAt: new Date("2026-09-01T10:00:00Z") },
  ] });
  const result = await read({ ...filters, breakdown: "buyer_type" });
  assert.equal(result.breakdowns.returning.totalJourneys, 1);
  assert.deepEqual(result.origins, [{ campaignId: "campaign", adId: "101", campaignName: "Launch", adName: "Entry A" }]);
  assert.doesNotMatch(JSON.stringify(result), /secret-touch|Wrong shop/);
  assert.equal((await read({ ...filters, breakdown: "payment_method" })).breakdowns.pix.totalJourneys, 1);
});

test("90 days read 1000 journeys and 2000 orders with a bounded number of statements", async t => {
  const { prisma, sql } = await setup(t);
  await sql.query(`INSERT INTO sales_journeys (merchant_id,id,entered_at,entry_sequence,last_activity_at,processed_at)
    SELECT 'store-a', n::text, t, n, t, t FROM generate_series(1,1000) n,
    LATERAL (SELECT '2026-12-21 13:00Z'::timestamptz - (n % 89)*interval '1 day' t) dates;
    INSERT INTO sales_journey_purchases (merchant_id,journey_id,order_id,paid_at)
    SELECT merchant_id,id,id||'-'||n,entered_at FROM sales_journeys CROSS JOIN generate_series(1,2) n`);
  let reads = 0;
  const measured = prisma.$extends({ query: { async $allOperations({ args, query }) { reads++; return query(args); } } });
  const start = performance.now();
  const result = await new GetSalesJourneyFunnelUseCase(measured as typeof prisma).execute(merchantId, { period: "90d" }, true, now);
  t.diagnostic("90d " + Math.round(performance.now() - start) + "ms, " + reads + " calls");
  assert.equal(result.totalJourneys, 1000);
  assert.equal(result.paidOrders, 2000);
  assert.ok(reads > 0 && reads <= 10);
});

test("ad verification outages follow the visible journeys without discarding confirmed origins", async t => {
  const {prisma,read,service}=await setup(t);
  await prisma.salesJourney.create({data:{...base,...ad,id:"verified"}});
  await prisma.salesJourneyBinding.create({data:{merchantId,journeyId:"verified",sessionKind:"conversation",sessionId:"id",revision:0}});
  await prisma.salesJourneyEvent.create({data:{merchantId,sessionKind:"conversation",sessionId:"id",revision:0,
    eventId:"retry",stage:"ad_referral",occurredAt:enteredAt,adStatus:"unavailable",channel:"whatsapp"}});
  const report=await read(filters);
  assert.equal(report.adVerification,"unavailable");
  assert.equal(report.origins?.[0].adId,"101");
  assert.equal((await read({channel:"storefront"})).adVerification,undefined);
  assert.equal((await service.execute(merchantId,{},false,now)).adVerification,undefined);
  await prisma.salesJourneyEvent.updateMany({where:{merchantId},data:{adStatus:"verified"}});
  assert.equal((await read(filters)).adVerification,undefined);
});
