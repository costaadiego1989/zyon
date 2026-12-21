import { readFile } from "node:fs/promises";
import type { TestContext } from "node:test";
import { testDatabase } from "../../meta-ads-agent/infrastructure/__tests__/database.js";

export async function checkoutSettingsDatabase(t: TestContext) {
  const db = await testDatabase();
  t.after(() => db.close());
  await db.sql.query(await readFile(new URL(
    "../../../../prisma/migrations/20260501133000_checkout_settings_module/migration.sql", import.meta.url,
  ), "utf8"));
  // The original checkout migration predates the schema's advanced rules field.
  await db.sql.query("ALTER TABLE checkout_settings ADD COLUMN advanced_rules jsonb NOT NULL DEFAULT '[]'");
  await db.sql.query("CREATE TABLE merchant_users(id text PRIMARY KEY)");
  await db.sql.query(await readFile(new URL(
    "../../../../prisma/migrations/20260501123000_agent_rules_module/migration.sql", import.meta.url,
  ), "utf8"));
  return db;
}
