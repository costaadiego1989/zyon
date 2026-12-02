import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { createProspectingLogicalDatabase } from "./prospecting-fixture.js";

// Reuse the existing loopback-only disposable PostgreSQL authority. Never use
// DATABASE_URL or the long-lived marketing fixture as a migration/drop target.
const root = fileURLToPath(new URL("../../../", import.meta.url));
const supplied = process.argv.slice(2);
const files = supplied.length ? supplied : ["apps/api/src/modules/marketing/application/marketing-conversations.service.integration.spec.ts"];
for (const file of files) {
  const resolved = path.resolve(root, file);
  if (!resolved.startsWith(path.join(root, "apps", "api", "src") + path.sep) || !resolved.endsWith(".spec.ts"))
    throw Error("marketing_native_test_path_invalid");
}
const database = await createProspectingLogicalDatabase();
process.stdout.write(`Owned local marketing database created: ${database.name}\n`);
try {
  for (const migration of ["20261127090000_merchant_marketing_crm", "20261127091000_marketing_message_order",
    "20261127092000_marketing_lifecycle", "20261127093000_marketing_purchase_amount", "20261127094000_marketing_unresolved_messages"]) {
    await database.pg.query(readFileSync(new URL(`../prisma/deploy-migrations/${migration}/migration.sql`, import.meta.url), "utf8"));
  }
  const child = spawnSync(process.execPath, ["--loader", pathToFileURL(path.join(root, "apps/api/tests/ready-prod-loader.mjs")).href,
    "--test", "--test-concurrency=1", ...files], { cwd: root, stdio: "inherit",
    env: { ...process.env, MARKETING_TEST_DATABASE_URL: database.databaseUrl } });
  if (child.error) throw Error("marketing_native_test_child_failed", { cause: child.error });
  process.exitCode = child.status ?? 1;
} finally {
  await database.close();
  process.stdout.write(`Owned local marketing database removed: ${database.name}\n`);
}
