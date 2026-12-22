import assert from "node:assert/strict";
import test from "node:test";
import { fixture, cart } from "./scheduler-db.js";

test("Zyon_SCH_01", async t => {
  const { client } = await fixture(t, async c => { await c.query(cart); });
  const jobs = async () => (await client.query("SELECT kind FROM recovery_schedule ORDER BY kind")).rows.map(x=>x.kind);
  assert.deepEqual(await jobs(), ["cart"]);
  await client.query("BEGIN; UPDATE checkout_sessions SET cart='{}'");
  assert.deepEqual(await jobs(), []);
  await client.query("ROLLBACK");
  for (const item of [{sku:"a",quantity:0}, {quantity:-1}, {quantity:0.5}, {quantity:"1"}, {sku:" "}, null]) {
    await client.query("UPDATE checkout_sessions SET cart=$1", [JSON.stringify({items:[item]})]);
    assert.deepEqual(await jobs(), []);
  }
  await client.query(`UPDATE checkout_sessions SET cart='{"items":[{"sku":"legacy"}]}'`);
  assert.deepEqual(await jobs(), ["cart"]);
  await client.query(`INSERT INTO storefront_carts (id, merchant_id,session_id,items,updated_at,expires_at)
    VALUES ('ref','a','s','[{"sku":"a","quantity":0}]',now(),timezone('UTC',now())+interval '1 hour')`);
  assert.deepEqual(await jobs(), []);
  await client.query(`UPDATE storefront_carts SET items='[{"sku":"legacy"}]'`);
  assert.deepEqual(await jobs(), ["cart"]);
  await client.query("UPDATE checkout_sessions SET updated_at=timezone('UTC',now())");
  assert.equal((await client.query("SELECT due_at - updated_at = interval '5 minutes' ok FROM recovery_schedule, checkout_sessions")).rows[0].ok,true);
  await client.query(`INSERT INTO whatsapp_sessions (id,merchant_id,buyer_phone,device_id,checkout_session_id,last_activity_at)
    VALUES ('wa','a','000','META_CLOUD:test','s',timezone('UTC',now()) + interval '1 minute')`);
  assert.deepEqual(await jobs(), ["cart","idle"]);
  await client.query("UPDATE checkout_sessions SET trigger_agent=false,abandonment_score=0");
  assert.deepEqual(await jobs(), ["idle","qualify"]);
  await client.query(`INSERT INTO checkout_settings (id,merchant_id,mode,widget_behavior,intervention_policy,trigger_rules,suppression_rules,handoff,updated_at)
    VALUES ('settings','a','automatic','{}','{"idleSeconds":600}','[]','{}','{}',now())`);
  assert.equal((await client.query("SELECT count(*)::int n FROM recovery_schedule,whatsapp_sessions WHERE due_at=last_activity_at+interval '600 seconds'")).rows[0].n,2);
  await client.query("UPDATE checkout_sessions SET trigger_agent=true,abandonment_score=0.6");
  await client.query(`INSERT INTO payment_intents(id,merchant_id,session_id,idempotency_key,amount_cents,currency,method,status,updated_at)
    VALUES ('pay','a','s','key',100,'BRL','pix','approved',now())`);
  assert.deepEqual(await jobs(), ["idle"]);
  await client.query("DELETE FROM whatsapp_sessions");
  assert.deepEqual(await jobs(), []);
});
