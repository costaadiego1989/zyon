import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import pg from "pg";
import { PrismaClient } from "@prisma/client";

// Dedicated loopback test database. Never inherit a project DATABASE_URL or .env.
const url = process.env.META_ADS_TEST_DATABASE_URL ?? "postgresql://meta_ads:meta-ads-local-test@127.0.0.1:15435/meta_ads";
if (process.env.META_ADS_TEST_DATABASE_URL) {
  const parsed = new URL(url);
  if (!["127.0.0.1", "localhost"].includes(parsed.hostname) || !["postgresql:", "postgres:"].includes(parsed.protocol)
    || !(parsed.pathname.startsWith("/meta_ads_test_") || parsed.pathname.startsWith("/prospecting_test_"))) throw new Error("isolated_meta_ads_test_database_required");
}
export async function testDatabase() {
  const schema = `mga_${process.pid}_${randomUUID().replaceAll("-", "")}`;
  const sql = new pg.Client({ connectionString: url });
  await sql.connect();
  await sql.query(`CREATE SCHEMA "${schema}"`);
  await sql.query(`SET search_path TO "${schema}"`);
  const prismaUrl = new URL(url); prismaUrl.searchParams.set("schema", schema);
  const prisma = new PrismaClient({ datasources: { db: { url: prismaUrl.toString() } } });
  const close = async () => {
    await prisma.$disconnect();
    await sql.query(`DROP SCHEMA "${schema}" CASCADE`);
    await sql.end();
  };
  try {
    await sql.query("CREATE TABLE merchants(id TEXT PRIMARY KEY)");
    await sql.query(await readFile(new URL("../../../../../prisma/migrations/20261114180000_meta_ads_agent/migration.sql", import.meta.url), "utf8"));
    await sql.query("INSERT INTO merchants(id) VALUES ('store-a'),('store-b')");
    return { sql, prisma, close };
  } catch (error) { await close(); throw error; }
}
