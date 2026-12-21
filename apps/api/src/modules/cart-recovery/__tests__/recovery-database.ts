import { readFile } from "node:fs/promises";
import type { TestContext } from "node:test";
import { journeyDatabase } from "../../checkout/__tests__/journey-database.js";

export async function recoveryDatabase(t: TestContext,
  beforeMigration?: (sql: Awaited<ReturnType<typeof journeyDatabase>>["sql"]) => Promise<void>) {
  const db = await journeyDatabase(t);
  const apply = async (migration: string) =>
    db.sql.query(await readFile(new URL(`../../../../prisma/migrations/${migration}/migration.sql`, import.meta.url), "utf8"));
  await apply("20260820000002_add_7_autonomous_feature_tables");
  await apply("20260906130000_recovery_attempt_claims");
  await apply("20261123153000_cart_recovery_follow_ups");
  await apply("20260825180000_add_post_sale_templates_and_context");
  await apply("20260905120000_recovery_template_lifecycle");
  // The legacy Meta columns predate the lifecycle migration.
  await db.sql.query(`ALTER TABLE post_sale_message_templates
    ADD COLUMN meta_category text, ADD COLUMN meta_language text DEFAULT 'pt_BR', ADD COLUMN meta_template_body text,
    ADD COLUMN meta_variable_map jsonb, ADD COLUMN twilio_content_sid text, ADD COLUMN meta_status text DEFAULT 'draft',
    ADD COLUMN meta_rejection_reason text;
    CREATE TABLE post_sale_scheduled_messages(status text)`);
  await apply("20260913170000_sales_template_versions");
  await beforeMigration?.(db.sql);
  await apply("20261221140000_recovery_template_steps");
  await db.sql.query(await readFile(new URL(
    "../../../../prisma/deploy-migrations/20261127210000_recovery_message_history/migration.sql", import.meta.url), "utf8"));
  return db;
}
