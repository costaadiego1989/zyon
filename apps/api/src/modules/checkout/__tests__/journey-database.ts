import { readFile } from "node:fs/promises";
import type { TestContext } from "node:test";
import { testDatabase } from "../../meta-ads-agent/infrastructure/__tests__/database.js";

export async function journeyDatabase(t: TestContext) {
  const db = await testDatabase();
  t.after(() => db.close());
  for (const migration of [
    "20260501103000_checkout_module",
    "20260613120000_outbox_durability_dlq",
    "20260906011000_outbox_leases",
    "20261221100000_sales_journeys",
  ]) {
    await db.sql.query(await readFile(new URL(`../../../../prisma/migrations/${migration}/migration.sql`, import.meta.url), "utf8"));
  }
  return db;
}
