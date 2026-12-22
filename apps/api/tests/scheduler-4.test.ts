import assert from "node:assert/strict";
import test from "node:test";
import { fixture } from "./scheduler-db.js";
import { RecoveryFollowUpJob } from "../src/modules/cart-recovery/infrastructure/jobs/recovery-follow-up.job.js";
import { PrismaRecoveryTemplateLifecycleRepository } from "../src/modules/whatsapp-templates/infrastructure/repositories/prisma-recovery-template-lifecycle.repository.js";
import { RecoveryTemplateLifecycleUseCase } from "../src/modules/whatsapp-templates/application/use-cases/recovery-template-lifecycle.use-case.js";
import { RecoveryTemplateMonitorJob } from "../src/modules/whatsapp-templates/infrastructure/recovery-template-monitor.job.js";
import { RecoveryQueue } from "../src/shared/recovery/recovery-queue.js";

test("Zyon_SCH_04", async t => {
  const { db,client } = await fixture(t);
  await client.query(`INSERT INTO recovery_follow_ups(id,merchant_id,session_id,attempt_id,step,status,due_at,expires_at,updated_at)
    SELECT i::text,'a','s','attempt',i,'pending',timezone('UTC',now())+(CASE i WHEN 1 THEN 24 ELSE 72 END)*interval '1 hour',
      now()+interval '5 days',now() FROM generate_series(1,2) i;
    INSERT INTO whatsapp_channel_configs (id,merchant_id,enabled,status,provider,updated_at)
      VALUES('config','a',true,'ACTIVE','META_CLOUD',now());
    INSERT INTO post_sale_message_templates (id,merchant_id,type,name,channel,body,is_active,meta_next_check_at,updated_at)
      VALUES('shared','a','cart_recovery','name','whatsapp','body',true,timezone('UTC',now()),now());
    INSERT INTO recovery_template_versions (id,merchant_id,step,channel,revision,author_id,tone,body,variable_map,content_hash,next_check_at)
      VALUES('version','a',1,'whatsapp',1,'author','direct','body','{}','hash',timezone('UTC',now()));`);
  const queue = new RecoveryQueue(db);
  assert.equal(await queue.take("reminder"),undefined);
  const plus = (hours:number) => new Date(Date.now()+hours*3600000);
  const first = (await queue.take("reminder",plus(24)))!;
  assert.equal(first.sourceId,"1");
  await client.query("UPDATE recovery_follow_ups SET status='dispatching' WHERE step=1");
  assert.equal(await queue.take("reminder",plus(71)),undefined);
  assert.equal((await queue.take("reminder",plus(72)))?.sourceId,"2");
  const seen: Record<string,any> = {};
  const capture = (key:string,rows:unknown[]=[])=>({findMany:async ({where}:any)=>{seen[key]=where;return rows;}});
  const store = {
    postSaleMessageTemplate:capture("shared"),recoveryTemplateVersion:capture("version"),
    merchant:capture("seed"),whatsAppChannelConfig:capture("config",[{merchantId:"a"}]),
    recoveryFollowUp:capture("reminder"),
  } as never;
  const follow = new RecoveryFollowUpJob(store,...Array(7).fill(null) as never);
  await follow.processScheduled(first);
  assert.equal(seen.reminder.merchantId,"a");
  assert.equal(seen.reminder.id,"1");
  assert.equal(seen.reminder.status,"pending");
  await client.query(`INSERT INTO recovery_attempts
    (id,merchant_id,session_id,global_user_id,abandonment_reason,abandonment_score,strategy_json,status)
    VALUES ('attempt','a','s','buyer','idle',0.8,'{}','sent');
    UPDATE recovery_follow_ups SET status='unknown' WHERE step=1;
    UPDATE recovery_follow_ups SET due_at=timezone('UTC',now())-interval '1 second' WHERE step=2`);
  const uncertain = new RecoveryFollowUpJob(db,...Array(7).fill(null) as never);
  await uncertain.processScheduled((await queue.take("reminder",plus(72)))!);
  const held = await db.recoveryFollowUp.findUniqueOrThrow({where:{id:"2"}});
  assert.equal(held.status,"cancelled");
  assert.equal(held.reason,"provider_acceptance_unknown");
  assert.equal(await queue.take("reminder",plus(73)),undefined);
  const repo = new PrismaRecoveryTemplateLifecycleRepository(store);
  const lifecycle = new RecoveryTemplateLifecycleUseCase(repo,{} as never,{} as never);
  const monitor = new RecoveryTemplateMonitorJob(repo,lifecycle,db);
  await monitor.runScheduled();
  assert.equal(seen.seed.id,"a");
  assert.equal(seen.config.merchantId,"a");
  assert.equal(seen.shared.id,"shared");
  assert.equal(seen.version.id,"version");
  assert.equal(seen.version.merchantId,"a");
  await client.query("UPDATE recovery_template_versions SET next_check_at=timezone('UTC',now()) + interval '1 hour'");
  assert.equal(await queue.take("version"),undefined);
  assert.equal((await queue.take("version",plus(1)))?.sourceId,"version");
  // A real row is fenced before polling Meta. Completing the old queue
  // token must not delete the status check requested by the provider.
  await client.query(`UPDATE post_sale_message_templates SET meta_status='submitted',twilio_content_sid='template',
    meta_waba_id='123456',meta_next_check_at=timezone('UTC',now())-interval '1 minute'`);
  const realRepo=new PrismaRecoveryTemplateLifecycleRepository(db);
  const observations: string[]=[];
  const config={merchantId:"a",provider:"META_CLOUD",enabled:true,status:"ACTIVE",
    credentials:{accessToken:"synthetic",wabaId:"123456",phoneNumberId:"987654"}};
  const realService=new RecoveryTemplateLifecycleUseCase(realRepo,{
    syncStatus:async()=>{
      const claim=await db.postSaleMessageTemplate.findUniqueOrThrow({where:{id:"shared"}});
      observations.push(claim.metaClaimToken??"");
      return {status:"submitted",contentSid:"template",retryAfterMs:120000};
    },
  } as never,{findByMerchantId:async()=>config} as never);
  const target=(await queue.take("shared"))!;
  const start=Date.now();
  await Promise.all([1,2].map(()=>realService.processDue(undefined,{...target,kind:"shared"})));
  assert.equal(observations.length,1);
  assert.ok(observations[0]);
  await queue.finish(target);
  const saved=await db.postSaleMessageTemplate.findUniqueOrThrow({where:{id:"shared"}});
  assert.equal(saved.metaClaimToken,null);
  assert.ok(saved.metaNextCheckAt!.getTime()>=start+120000);
  assert.equal(await queue.take("shared",new Date(start+119999)),undefined);
  assert.equal((await queue.take("shared",saved.metaNextCheckAt!))?.sourceId,"shared");
  await monitor.onModuleDestroy();
});
