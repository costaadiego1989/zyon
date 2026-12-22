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
    "20260504120000_chat_and_theme",
    "20260818000000_add_ab_testing_prompts",
    "20260902000000_add_checkout_event_metadata",
    "20260903000000_add_storefront_cart_free_shipping",
    "20260925010000_checkout_payment_selection",
    "20261221100000_sales_journeys",
    "20261221110000_sales_journey_retention",
    "20261221120000_journey_referrals",
    "20261221130000_journey_ad_evidence",
  ]) {
    await db.sql.query(await readFile(new URL(`../../../../prisma/migrations/${migration}/migration.sql`, import.meta.url), "utf8"));
  }
  // Columns from migrations that also require unrelated billing and service tables.
  await db.sql.query(`ALTER TABLE checkout_sessions ADD COLUMN service_origin text, ADD COLUMN service_origin_proof jsonb,
    ADD COLUMN shipping_options jsonb, ADD COLUMN cohort text, ADD COLUMN features_applied jsonb,
    ADD COLUMN ai_cost_cents int NOT NULL DEFAULT 0, ADD COLUMN strategy_context_version int NOT NULL DEFAULT 0,
    ADD COLUMN version int NOT NULL DEFAULT 0`);
  return db;
}
