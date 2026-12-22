import {test} from 'node:test';
import type { PrismaClient } from "@prisma/client";
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {applicationFixture} from '../application/__tests__/fixture.js';
import type {AttributionReceipt} from '../domain/types.js';
import {PrismaAttributionTouchRepository} from './prisma-attribution-touch.repository.js';
const receipt=(campaignId='campaign-a',sessionId='session-a'):AttributionReceipt=>({id:'receipt-a',campaignId,sessionId,source:'store',consent:true,consentVersion:'v1',grantedAt:'2026-11-22T12:00:00Z',revokedAt:null,fbc:null,fbp:null});
async function setup(){const f=await applicationFixture();f.setNow('2026-11-22T12:00:00.000Z');const repo=new PrismaAttributionTouchRepository(f.prisma,f.clock);return{...f,touches:repo};}
test('touch repository captures distinct campaign clicks with server time and durable observation order',async t=>{const f=await setup();t.after(()=>f.close());const a=await f.touches.capture('store-a',receipt(),'click-a'),b=await f.touches.capture('store-a',receipt('campaign-b'),'click-b');assert.equal(a.observedAt,f.clock().toISOString());assert.equal(a.observationSequence,1);assert.equal(b.observationSequence,2);assert.notEqual(a.id,b.id);assert.equal((await f.repo.read('store-a')).attributionObservationSequence,2);});
test('touch repository concurrent replay stores one observation and rejects reused foreign content',async t=>{const f=await setup();t.after(()=>f.close());const results=await Promise.all([f.touches.capture('store-a',receipt(),'click-a'),f.touches.capture('store-a',receipt(),'click-a')]);assert.deepEqual(results[0],results[1]);await assert.rejects(f.touches.capture('store-a',receipt('campaign-b'),'click-a'),{code:'attribution_touch_conflict'});assert.equal((await f.repo.listRecords('store-a','attribution_touch')).length,1);assert.equal((await f.repo.read('store-a')).attributionObservationSequence,1);});
test('touch repository indexed query is bounded by tenant session and inclusive observation period',async t=>{const f=await setup();t.after(()=>f.close());await f.touches.capture('store-a',receipt(),'click-a');await f.touches.capture('store-b',receipt(),'click-b');await f.touches.capture('store-a',receipt('campaign-b','session-b'),'click-c');f.setNow('2026-11-22T12:00:00.001Z');await f.touches.capture('store-a',receipt(),'click-d');const rows=await f.touches.eligible('store-a',['session-a'],'2026-11-15T12:00:00.000Z','2026-11-22T12:00:00.000Z');assert.deepEqual(rows.map(r=>r.idempotencyKey),['click-a']);assert.equal(rows[0].merchantId,'store-a');});
test('touch repository rolls back observation counter and immutable row together',async t=>{const f=await setup();t.after(()=>f.close());await f.sql.query("ALTER TABLE meta_ads_agent_records ADD CONSTRAINT reject_touch CHECK(kind<>'attribution_touch')");await assert.rejects(f.touches.capture('store-a',receipt(),'click-a'));assert.equal((await f.repo.read('store-a')).attributionObservationSequence,undefined);assert.equal((await f.repo.listRecords('store-a','attribution_touch')).length,0);});
test('touch repository additive index migration preserves existing legacy receipts',async t=>{const f=await setup();t.after(()=>f.close());await f.repo.mutate('store-a',[],()=>({result:null,records:[{key:'attribution-session:session-a',kind:'attribution',payload:receipt(),createdAt:f.clock().toISOString()}]}));const migration=await readFile(new URL('../../../../prisma/migrations/20261122120000_ads_attribution_touches/migration.sql',import.meta.url),'utf8');await f.sql.query(migration);const index=await f.sql.query("SELECT indexdef FROM pg_indexes WHERE schemaname=current_schema() AND indexname='meta_ads_attribution_touch_session_idx'");assert.equal(index.rows.length,1);assert.match(index.rows[0].indexdef,/merchant_id/);assert.match(index.rows[0].indexdef,/sessionId/);assert.match(index.rows[0].indexdef,/created_at/);assert.deepEqual((await f.repo.getRecord('store-a','attribution-session:session-a'))!.payload,receipt());});
test('touch repository validates session and period inputs before querying another scope',async t=>{const f=await setup();t.after(()=>f.close());await assert.rejects(f.touches.capture('store-a',{...receipt(),sessionId:null},'click-a'),{code:'invalid_identifier'});await assert.rejects(f.touches.eligible('store-a',['session-a'],'invalid','2026-11-22'),{code:'attribution_period_invalid'});assert.deepEqual(await f.touches.eligible('store-a',[],'2026-11-15T12:00:00Z','2026-11-22T12:00:00Z'),[]);assert.equal((await f.repo.listRecords('store-a','attribution_touch')).length,0);});

for (const paidAt of ["2026-11-22T12:00:00.000Z", "2026-01-01T00:00:00.001Z", "2024-03-01T02:59:59.999Z"]) {
  test(`touch window includes exactly 168 hours through ${paidAt} in both SQL timezones`, async t => {
    const f = await setup();
    t.after(() => f.close());
    const end = Date.parse(paidAt);
    const start = end - 168 * 3600000;
    for (const [name, time] of [["before", start - 1], ["start", start], ["payment", end], ["after", end + 1]] as const) {
      f.setNow(new Date(time).toISOString());
      await f.touches.capture("store-a", receipt(), name);
    }

    const sessions = await Promise.all(["UTC", "America/Sao_Paulo"].map(zone =>
      f.prisma.$transaction(async tx => {
        await tx.$queryRaw`SELECT set_config('TimeZone', ${zone}, true)`;
        const [session] = await tx.$queryRaw<Array<{ zone: string; pid: number }>>`SELECT current_setting('TimeZone') AS zone, pg_backend_pid() AS pid`;
        assert.equal(session.zone, zone);
        const repo = new PrismaAttributionTouchRepository(tx as PrismaClient, f.clock);
        const touches = await repo.eligible("store-a", ["session-a"], new Date(start).toISOString(), paidAt);
        return { pid: session.pid, clicks: touches.map(click => [click.idempotencyKey, click.observedAt]) };
      })
    ));
    assert.notEqual(sessions[0].pid, sessions[1].pid);
    for (const session of sessions) {
      assert.deepEqual(session.clicks, [["payment", paidAt], ["start", new Date(start).toISOString()]]);
    }
  });
}
