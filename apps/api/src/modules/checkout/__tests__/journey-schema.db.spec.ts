import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test, type TestContext } from "node:test";
import { testDatabase } from "../../meta-ads-agent/infrastructure/__tests__/database.js";

const merchantId = "store-a";
const now = new Date("2026-12-21T10:00:00Z");
const journey = { merchantId, id: "journey", enteredAt: now, entrySequence: 1n, lastActivityAt: now, processedAt: now };
const binding = { merchantId, journeyId: journey.id, sessionKind: "checkout", sessionId: "session", revision: 0 };
const legacy = { merchantId, purchases: { "order-a": { orderId: "order-a", campaignId: "campaign-a", netRevenueCents: 10295 } } };

async function migrate(t: TestContext) {
  const db = await testDatabase();
  t.after(() => db.close());
  await db.prisma.metaAdsAgentStore.create({ data: { merchantId, state: legacy } });
  await db.sql.query(await readFile(new URL("../../../../prisma/migrations/20261221100000_sales_journeys/migration.sql", import.meta.url), "utf8"));
  await db.sql.query("CREATE TABLE whatsapp_sessions(id text PRIMARY KEY, merchant_id text NOT NULL)");
  await db.sql.query(await readFile(new URL("../../../../prisma/migrations/20261221120000_journey_referrals/migration.sql", import.meta.url), "utf8"));
  await db.sql.query(await readFile(new URL("../../../../prisma/migrations/20261221130000_journey_ad_evidence/migration.sql", import.meta.url), "utf8"));
  return db.prisma;
}

test("migration preserves campaign and net amount without inventing an ad or an entry", async t => {
  const db = await migrate(t);
  const store = await db.metaAdsAgentStore.findUniqueOrThrow({ where: { merchantId } });
  assert.deepEqual(store.state, legacy);
  assert.equal(await db.salesJourneyPurchase.count(), 0);
  assert.equal(await db.salesJourney.count(), 0);
  const entry = await db.salesJourney.create({ data: journey });
  assert.deepEqual([entry.entryChannel, entry.entryCampaignId, entry.entryAdId], [null, null, null]);
});

test("a binding is unique for the session revision and cannot point across merchants", async t => {
  const db = await migrate(t);
  await db.salesJourney.create({ data: journey });
  await db.salesJourneyBinding.create({ data: binding });
  await assert.rejects(db.salesJourneyBinding.create({ data: binding }), { code: "P2002" });
  await assert.rejects(db.salesJourneyBinding.create({ data: { ...binding, merchantId: "store-b" } }), { code: "P2003" });
  await db.salesJourneyBinding.create({ data: { ...binding, revision: 1 } });
  assert.equal(await db.salesJourneyBinding.count({ where: { merchantId } }), 2);
});

test("a replay cannot replace the original event or duplicate the canonical purchase", async t => {
  const db = await migrate(t);
  const event = { merchantId, eventId: "paid", sessionKind: "checkout", sessionId: "session", revision: 0,
    stage: "payment_confirmed", occurredAt: now, orderId: "order-a" };
  const first = await db.salesJourneyEvent.create({ data: event });
  await assert.rejects(db.salesJourneyEvent.create({ data: { ...event, occurredAt: new Date(0) } }), { code: "P2002" });
  const other = await db.salesJourneyEvent.create({ data: { ...event, merchantId: "store-b" } });
  assert.ok(other.sequence > first.sequence);
  assert.deepEqual(await db.salesJourneyEvent.findMany({ where: { merchantId } }), [first]);
  await db.salesJourney.create({ data: journey });
  const purchase = { merchantId, orderId: event.orderId, journeyId: journey.id, paidAt: now };
  await db.salesJourneyPurchase.create({ data: purchase });
  await assert.rejects(db.salesJourneyPurchase.create({ data: purchase }), { code: "P2002" });
  assert.equal(await db.salesJourneyPurchase.count({ where: { merchantId } }), 1);
});

test("the deployment history contains the same four journey migrations as the integration database", async () => {
  const root = new URL("../../../../prisma/", import.meta.url);
  for (const migration of [
    "20261221100000_sales_journeys",
    "20261221110000_sales_journey_retention",
    "20261221120000_journey_referrals",
    "20261221130000_journey_ad_evidence",
  ]) {
    const sql = async (directory: string) =>
      (await readFile(new URL(`${directory}/${migration}/migration.sql`, root), "utf8")).replaceAll("\r\n", "\n");
    assert.equal(await sql("deploy-migrations"), await sql("migrations"), migration);
  }
});
