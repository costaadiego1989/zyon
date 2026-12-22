import { RecoveryScannerJob } from "../src/modules/cart-recovery/infrastructure/jobs/recovery-scanner.job.js";
import { RecoveryFollowUpJob } from "../src/modules/cart-recovery/infrastructure/jobs/recovery-follow-up.job.js";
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
  await client.query("DELETE FROM recovery_schedule WHERE merchant_id='shop'");
  // Nest can destroy providers in parallel. The scanner stopping is not a
  // withdrawal of consent for a reminder already claimed by the other job.
  const now=Date.now(), activity=new Date(now-26*3600_000);
  const scope={merchantId:"m",sessionId:"s"}, buyer={globalUserId:"buyer",email:"buyer@example.invalid"};
  await db.merchant.create({data:{id:"m",name:"shop"}});
  const attempt=await db.recoveryAttempt.create({data:{
    ...scope,globalUserId:buyer.globalUserId,abandonmentReason:"idle",abandonmentScore:0.8,
    strategyJson:{type:"reassurance"},lastBuyerActivityAt:activity,status:"sent",sentAt:new Date(now-25*3600_000),
  }});
  await db.recoveryFollowUp.createMany({data:[1,2].map(step=>({
    ...scope,step,attemptId:attempt.id,dueAt:new Date(now+(step===1?-60000:48*3600_000)),expiresAt:new Date(now+72*3600_000),
  }))});
  const entered=Promise.withResolvers<void>(), resume=Promise.withResolvers<void>();
  const sessions={getSession:async()=>{
    entered.resolve();
    await resume.promise;
    return {...scope,globalUserId:buyer.globalUserId,updatedAt:activity,cart:{items:[{quantity:1}]}};
  }} as never;
  const scanner=new RecoveryScannerJob(sessions,null!,null!,null!,null!,db,null!);
  let sends=0;
  const follow=new RecoveryFollowUpJob(db,sessions,
    {findByGlobalUserId:async()=>buyer} as never,
    {canContact:async()=>true} as never,
    {execute:async input=>{
      await input.assertDispatchAuthorized("email");
      sends++;
      return {channel:"email",status:"sent",messageId:"synthetic"};
    }} as never,{execute:async()=>"https://example.invalid/resume"} as never,
    scanner,{getConfig:async()=>({active_strategy:"reassurance"})} as never);
  const pending=follow["worker"].run();
  await Promise.race([entered.promise,pending.then(()=>assert.fail("authorization never started"))]);
  const draining=follow.onModuleDestroy();
  await scanner.onModuleDestroy();
  resume.resolve();
  await draining;
  assert.equal(sends,1);
  const campaign=await db.recoveryFollowUp.findMany({where:scope,orderBy:{step:"asc"}});
  assert.deepEqual(campaign.map(row=>row.status),["sent","pending"]);
});
