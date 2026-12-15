import { test } from "node:test";
import assert from "node:assert/strict";
import { Client } from "pg";
test("SALES-01 Modelo de dados", async () => {
  const db = new Client({connectionString:"postgresql://postgres:saleslocal@127.0.0.1:15642/sales_local"});
  await db.connect();
  try {
    await db.query("BEGIN");
    await db.query("INSERT INTO sales_rotation_configs (merchant_id,version,effective_at,mode,rate_bps,members) VALUES ('schema-test',1,now(),'traditional',400,'[]')");
    assert.equal((await db.query("SELECT enabled FROM sales_rotation_configs WHERE merchant_id='schema-test'")).rows[0].enabled,false);
    const write = "INSERT INTO sales_attributions (merchant_id,order_id,created_at,origin,version,base_cents,rate_bps,credit_cents) VALUES ('schema-test','order',now(),'unassigned',1,0,0,0)";
    await db.query(write);
    await assert.rejects(db.query(write),{code:"23505"});
  } finally { await db.query("ROLLBACK"); await db.end(); }
});
