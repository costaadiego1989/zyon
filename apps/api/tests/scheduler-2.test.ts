import assert from "node:assert/strict";
import test from "node:test";
import { fixture } from "./scheduler-db.js";
import { RecoveryQueue } from "../src/shared/recovery/recovery-queue.js";

test("Zyon_SCH_02", async t => {
  const { db, client } = await fixture(t);
  const a = new RecoveryQueue(db), b = new RecoveryQueue(db);
  const plan = (id: string, seconds=0) => client.query(
    "SELECT recovery_plan('cart','a',$1,timezone('UTC',now())+ $2 * interval '1 second')",[id,seconds]);
  await plan("s", -60);
  const claims = (await Promise.all([a.take("cart"), b.take("cart")])).filter(x => !!x);
  assert.equal(claims.length, 1);
  assert.equal(claims[0].merchantId,"a");
  await plan("s", 60);
  await a.finish(claims[0]);
  assert.equal(await a.take("cart"),undefined);
  assert.equal((await client.query("SELECT count(*)::int n FROM recovery_schedule")).rows[0].n,1);
  await plan("s",-60);
  const lost = (await a.take("cart"))!;
  const later = new Date(Date.now()+125000);
  const replacement = (await b.take("cart", later))!;
  assert.notEqual(lost.lease, replacement.lease);
  await a.finish(lost);
  await b.defer(replacement, new Date(later.getTime()+1000));
  assert.equal(await a.take("cart",later),undefined);
  await a.finish((await a.take("cart",new Date(later.getTime()+2000)))!);
  const tied = new Date(Date.now()+1000);
  await client.query(`SELECT recovery_plan('version',m,i::text,$1::timestamp)
    FROM unnest(ARRAY['A','B','C']) m, generate_series(1,4) i`,[tied.toISOString()]);
  const turns = [];
  for (let n=0; n<9; n++) turns.push((await a.take("version",tied))?.merchantId);
  assert.deepEqual(turns,["A","B","C","A","B","C","A","B","C"]);
  // Several pages of cancelled tenants must not hide a valid deadline.
  await client.query(`DO $$ BEGIN
    PERFORM recovery_plan('idle','gone_'||i,'s',timezone('UTC',now())-interval '2 hours') FROM generate_series(1,40) i;
    PERFORM recovery_plan('idle','gone_'||i,'s',NULL) FROM generate_series(1,40) i;
    END $$`);
  await client.query("SELECT recovery_plan('idle','crash','single',timezone('UTC',now()))");
  const live = new Date(Date.now() + 1000);
  const crashed = await a.take("idle", live);
  assert.equal(crashed?.merchantId, "crash");
  assert.equal(await b.take("idle",new Date(live.getTime()+29999)),undefined);
  const rescued = await b.take("idle",new Date(live.getTime()+30000));
  assert.equal(rescued?.sourceId,"single");
  await b.finish(rescued!);
  await client.query(`SELECT recovery_plan('idle','large',i::text,timezone('UTC',now()) - interval '1 hour')
    FROM generate_series(1,10000) i`);
  await client.query("SELECT recovery_plan('idle','small','s',timezone('UTC',now())-interval '1 minute')");
  assert.equal((await a.take("idle"))?.merchantId,"large");
  assert.equal((await b.take("idle"))?.merchantId,"small");
  assert.equal((await a.take("idle"))?.merchantId,"large");
  await client.query("ANALYZE recovery_schedule");
  const planRows = await client.query("EXPLAIN SELECT source_id FROM recovery_schedule WHERE kind='idle' AND merchant_id='large' AND available_at <= timezone('UTC',now()) ORDER BY available_at, source_id LIMIT 1");
  assert.match(JSON.stringify(planRows.rows),/recovery_schedule_due_idx/);
});
