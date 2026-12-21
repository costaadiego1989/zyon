import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { journeyDatabase } from "../../__tests__/journey-database.js";
import { ListActiveJourneysUseCase } from "./list-active-journeys.use-case.js";

const merchantId = "store-a";
const now = new Date("2026-12-21T16:00:00.000Z");
const enteredAt = new Date("2026-12-20T12:00:00.000Z");
const from = new Date("2026-12-21T15:30:00.000Z");
const base = { merchantId, enteredAt, entrySequence: 1n, processedAt: now, lastActivityAt: now,
  entryCampaignId: "launch", entryAdId: "101", entryChannel: "whatsapp", entryTouchId: "private-click" };
const filters = { channel: "whatsapp", campaignId: "launch", adId: "101" } as const;

async function setup(t: TestContext) {
  const db = await journeyDatabase(t);
  const service = new ListActiveJourneysUseCase(db.prisma);
  await db.prisma.salesJourney.createMany({ data: [
    { ...base, id: "opening", lastActivityAt: from, productViewedAt: from },
    { ...base, id: "active", checkoutStartedAt: now },
    { ...base, id: "tied", cartAddedAt: now },
    { ...base, id: "inactive", lastActivityAt: new Date(from.getTime() - 1) },
    { ...base, id: "future", lastActivityAt: new Date(now.getTime() + 1) },
    { ...base, id: "other-channel", entryChannel: "storefront" },
    { ...base, id: "other-ad", entryAdId: "102" },
    { ...base, id: "legacy", entryAdId: null, entryChannel: null },
    { ...base, id: "foreign", merchantId: "store-b", entryAdId: "103" },
  ] });
  return { ...db, service };
}

test("recent activity retains yesterday's entry, includes both exact boundaries and excludes inactive and future rows", async t => {
  const { service } = await setup(t);
  const result = await service.execute(merchantId, filters, true, now);
  assert.deepEqual(result.window, { minutes: 30, from: from.toISOString(), to: now.toISOString() });
  assert.equal(result.total, 3);
  assert.deepEqual(result.sessions.map(row => [row.journeyId, row.stage]), [
    ["active", "checkout_started"], ["tied", "cart_added"], ["opening", "product_viewed"],
  ]);
  assert.equal(result.sessions[0].entryChannel, "whatsapp");
  assert.equal(result.sessions[0].adId, "101");
  assert.equal(result.sessions[0].campaignId, "launch");
  assert.equal(result.sessions[0].lastActivityAt, now.toISOString());
  assert.doesNotMatch(JSON.stringify(result), /private-click/);
});

test("pagination uses a deterministic tie break, reports the scoped total and hides media for staff", async t => {
  const { service } = await setup(t);
  const page = (n: number) => service.execute(merchantId, { page: n, pageSize: 2 }, false, now);
  const first = await page(1), second = await page(2), empty = await page(4);
  assert.equal(first.total, 6);
  assert.deepEqual(first.sessions.map(row => row.journeyId), ["active", "legacy"]);
  assert.deepEqual(second.sessions.map(row => row.journeyId), ["other-ad", "other-channel"]);
  assert.equal(second.page, 2);
  assert.equal(second.pageSize, 2);
  assert.equal(first.sessions[1].entryChannel, "unknown");
  assert.equal(empty.total, 6);
  assert.deepEqual(empty.sessions, []);
  assert.doesNotMatch(JSON.stringify(first), /campaignId|adId|launch|private-click/);
});

test("session risk comes from the latest linked checkout only and contact details stay private", async t => {
  const { service, prisma } = await setup(t);
  await prisma.salesJourneyBinding.create({ data: { merchantId, journeyId: "active", sessionKind: "checkout", sessionId: "linked" } });
  for (const store of [merchantId,"store-b"]) {
    await prisma.checkoutSession.create({ data: {
      merchantId: store, sessionId: "linked", conversationId: "secret", globalUserId: "buyer", cart: {},
      customer: { email: "hidden@example.test" }, abandonmentScore: store === merchantId ? 0.6 : 0.9,
      createdAt: enteredAt, updatedAt: now,
    } });
  }
  const rows = await service.execute(merchantId, filters, true, now);
  assert.equal(rows.sessions[0].abandonmentScore, 0.6);
  assert.equal(rows.sessions[1].abandonmentScore, null);
  assert.doesNotMatch(JSON.stringify(rows), /linked|hidden@example|secret|buyer/);
});

test("invalid pages, unauthorized media and foreign evidence fail, reads never fall back to an empty list", async t => {
  const { service, sql } = await setup(t);
  for (const opts of [{ page: 0 }, { page: 1.2 }, { pageSize: 101 }, { pageSize: 0 }, { page: 2 ** 40 }]) {
    await assert.rejects(service.execute(merchantId, opts, false, now), /journey_page/);
  }
  await assert.rejects(service.execute(merchantId, filters, false, now), /journey_media/);
  await assert.rejects(service.execute(merchantId, { ...filters, adId: "103" }, true, now), /journey_origin/);
  await sql.query("ALTER TABLE sales_journeys RENAME TO unavailable");
  await assert.rejects(service.execute(merchantId, {}, false, now), /sales_journeys/);
});
