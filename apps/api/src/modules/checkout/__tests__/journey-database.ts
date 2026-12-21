import { readFile } from "node:fs/promises";
import type { TestContext } from "node:test";
import { testDatabase } from "../../meta-ads-agent/infrastructure/__tests__/database.js";

export async function journeyDatabase(t: TestContext) {
  const db = await testDatabase();
  t.after(() => db.close());
  await db.sql.query("CREATE TABLE whatsapp_sessions(id text PRIMARY KEY, merchant_id text NOT NULL)");
  for (const migration of [
    "20260501103000_checkout_module",
    "20260613120000_outbox_durability_dlq",
    "20260906011000_outbox_leases",
    "20260815000000_storefront_cart_persistence",
    "20261221100000_sales_journeys",
    "20261221110000_sales_journey_retention",
    "20261221120000_journey_referrals",
  ]) {
    await db.sql.query(await readFile(new URL(`../../../../prisma/migrations/${migration}/migration.sql`, import.meta.url), "utf8"));
  }
  return db;
}
