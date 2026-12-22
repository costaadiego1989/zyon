import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
const { Client } = createRequire(import.meta.url)("pg");
import { resolve } from "node:path";

test("T2-migration preserves old settings and prevents duplicate decisions", async () => {
  const url = new URL(process.env.TEST_DATABASE_URL!);
  assert.equal(url.hostname, "127.0.0.1");
  const client = new Client({ connectionString: url.href });
  await client.connect();
  try {
    await client.query("BEGIN");
    await client.query('CREATE SCHEMA "conversion_' + process.pid + '"');
    await client.query('SET LOCAL search_path TO "conversion_' + process.pid + '"');
    await client.query("CREATE TABLE checkout_settings (merchant_id text PRIMARY KEY); INSERT INTO checkout_settings VALUES ('old')");
    await client.query("CREATE TABLE checkout_sessions (merchant_id text, session_id text, PRIMARY KEY(merchant_id,session_id)); INSERT INTO checkout_sessions VALUES ('a','s'), ('b','s')");
    const sql = await readFile(resolve(import.meta.dirname, "../../../../prisma/deploy-migrations/20261221000100_checkout_conversion/migration.sql"), "utf8");
    await client.query(sql);
    assert.deepEqual((await client.query("SELECT * FROM checkout_settings")).rows, [{ merchant_id: "old", conversion: null }]);
    const insert = "INSERT INTO checkout_conversion_decisions (merchant_id,session_id,offer_id,decision,result) VALUES ($1,'s','offer','accepted','{}')";
    await client.query(insert, ["a"]);
    await client.query(insert, ["b"]);
    await assert.rejects(client.query(insert, ["a"]), { code: "23505" });
  } finally {
    await client.query("ROLLBACK");
    await client.end();
  }
});
