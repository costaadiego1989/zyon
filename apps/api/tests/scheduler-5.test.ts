import assert from "node:assert/strict";
import test from "node:test";
import { fixture } from "./scheduler-db.js";
import { RecoveryWorker } from "../src/shared/recovery/recovery-queue.js";
import { startRecoveryJobs } from "../src/shared/recovery/recovery-runtime.js";

test("Zyon_SCH_05", async t => {
  const old = process.env.RECOVERY_WORKER_MODE;
  process.env.RECOVERY_WORKER_MODE = "external";
  t.after(()=>{ if(old === undefined) delete process.env.RECOVERY_WORKER_MODE; else process.env.RECOVERY_WORKER_MODE=old; });
  const { db,client } = await fixture(t);
  const timers: number[] = [];
  const mock = t.mock.method(globalThis,"setInterval",(_callback:Function, ms:number)=>{
    timers.push(ms);
    return {unref(){}};
  });
  const starts: boolean[] = [];
  const names:string[]=[];
  startRecoveryJobs({get:(type:Function)=>{
    names.push(type.name);
    return {start:(dedicated:boolean)=>{starts.push(dedicated);}};
  }} as never);
  assert.deepEqual(names,["RecoveryScannerJob","RecoveryFollowUpJob","WhatsAppIdleJob","RecoveryTemplateMonitorJob"]);
  assert.deepEqual(starts,[true,true,true,true]);
  const release = Promise.withResolvers<void>();
  const claimed = Promise.withResolvers<void>();
  let active=0;
  const work = new RecoveryWorker(db,"reminder",async()=>{
    active++;
    if (active===2) claimed.resolve();
    await release.promise;
    active--;
  },2);
  work.start(60000);
  assert.deepEqual(timers,[]);
  work.start(60000,true);
  work.start(60000,true);
  assert.deepEqual(timers,[60000]);
  mock.mock.restore();
  await client.query("SELECT recovery_plan('reminder','shop',i::text,timezone('UTC',now())) FROM generate_series(1,4) i");
  const one = work.run();
  assert.equal(work.run(),one);
  await claimed.promise;
  let closed=false;
  const close=work.stop().then(()=>{closed=true;});
  assert.equal(closed,false);
  release.resolve();
  await close;
  assert.equal(active,0);
  await work.run();
  assert.equal((await client.query("SELECT count(*)::int n FROM recovery_schedule")).rows[0].n,2);
});
