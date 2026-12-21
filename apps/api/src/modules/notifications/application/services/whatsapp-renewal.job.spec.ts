import "reflect-metadata";
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { renewalNotice, renewalEmail } from "../../domain/whatsapp-renewal.js";
import { PrismaWhatsAppRenewalRepository } from "../../infrastructure/repositories/prisma-whatsapp-renewal.repository.js";
import { WhatsAppRenewalJob } from "./whatsapp-renewal.job.js";

const deadline = "2026-12-11T18:15:05.036Z";
const start = new Date("2026-12-04T18:15:05.036Z");

test("authorization warning covers exactly the final week and a distinct expiration", () => {
  assert.equal(renewalNotice("a", deadline, new Date(+start-1)), null);
  for (const invalid of [null, undefined, "", "unknown", "2026-02-31T18:15:05.036Z"])
    assert.equal(renewalNotice("a", invalid, start), null);
  const due = renewalNotice("a", deadline, start)!;
  assert.equal(due.stage,"upcoming");
  assert.equal(due.id,renewalNotice("a",deadline,new Date(Date.parse(deadline)-1))!.id);
  const expired = renewalNotice("a",deadline,new Date(deadline))!;
  assert.equal(expired.stage,"expired");
  assert.notEqual(expired.id,due.id);
  assert.notEqual(expired.id,renewalNotice("b",deadline,new Date(deadline))!.id);
  const message = renewalEmail(expired, "<loja>", "https://example.test");
  assert.match(message.html,/&lt;loja&gt;/);
  assert.match(message.text,/11\/12\/2026 às 15:15/);
  assert.match(message.html,/https:\/\/example.test\/#whatsapp-seller/);
  assert.match(message.text,/Reconectar WhatsApp/);
});

const url = process.env.WHATSAPP_RENEWAL_TEST_URL;
test("parallel workers, reauthorization, expired catch-up and delivery retries", {skip: !url}, async t => {
  const local = new URL(url!);
  assert.equal(local.hostname,"127.0.0.1");
  assert.match(local.pathname,/^\/whatsapp_renewal_test_[a-z0-9_]+$/);
  const db = new PrismaClient({datasources:{db:{url:url!}}});
  const repo = new PrismaWhatsAppRenewalRepository(db);
  const saved = process.env.DASHBOARD_PUBLIC_URL;
  process.env.DASHBOARD_PUBLIC_URL = "https://example.test";
  const ids = Array.from({length:4},()=>randomUUID());
  t.after(async()=>{
    if (saved) process.env.DASHBOARD_PUBLIC_URL=saved; else delete process.env.DASHBOARD_PUBLIC_URL;
    await db.merchantNotification.deleteMany({where:{merchantId:{in:ids}}});
    await db.merchant.deleteMany({where:{id:{in:ids}}});
    await db.$disconnect();
  });
  const emails: string[] = [];
  const makeJob = () => new WhatsAppRenewalJob(repo, {send: async input => {
    assert.equal(input.requireDelivery,true);
    emails.push(input.to + "/" + input.idempotencyKey);
    return {status:emails.length===1?"skipped":"sent",messageId:"local"};
  }});
  for (const [i,id] of ids.entries()) {
    await db.merchant.create({data:{id,name:"QA",users:{create:[
      {role:"owner",email:id+"@example.test"},
      {role:"owner",email:id+"-disabled@example.test",disabledAt:start},
    ]}}});
    await db.whatsAppChannelConfig.create({data:{id,merchantId:id,enabled:true,
      provider:"META_CLOUD", status:i===2?"DISCONNECTED":"ACTIVE",
      credentials:i===3?{}:{tokenExpiresAt:deadline}}});
  }
  const parallel = async (time: Date) => Promise.all([makeJob().run(()=>time),makeJob().run(()=>time)]);
  await parallel(start);
  assert.equal(emails.length,2);
  await parallel(new Date(+start+15*60000));
  assert.equal(emails.length,3);
  assert.equal(new Set(emails).size,2);
  const stale = (await repo.candidates(start,"")).find(row=>row.id===ids[0])!;
  await db.whatsAppChannelConfig.update({where:{id:ids[0]},data:{credentials:{tokenExpiresAt:"2027-02-01T00:00:00.000Z"}}});
  assert.equal(await repo.claim(stale,renewalNotice(stale.id,deadline,new Date(deadline))!,new Date(deadline)),undefined);
  await parallel(new Date(deadline));
  await parallel(new Date(Date.parse(deadline)+86400000));
  assert.equal(emails.length,4);
  assert.ok(emails[3]?.startsWith(ids[1]+"@example.test/"));
  assert.equal(await db.merchantNotification.count({where:{merchantId:{in:ids}}}),3);
});

test("sandbox startup previews the schedule without claiming notices or sending mail", async () => {
  const previous = process.env.RAILWAY_ENVIRONMENT_NAME;
  process.env.RAILWAY_ENVIRONMENT_NAME = "sandbox";
  const calls: string[] = [];
  const job = new WhatsAppRenewalJob({
    candidates:async()=>{calls.push("preview");return [{id:"a",deadline}];},
    claim:async()=>{calls.push("claim");},
  } as never, { send:async()=>{calls.push("send");return {status:"skipped",messageId:""};} });
  try {
    job.onModuleInit();
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(calls,["preview"]);
  } finally {
    job.onModuleDestroy();
    if (previous === undefined) delete process.env.RAILWAY_ENVIRONMENT_NAME;
    else process.env.RAILWAY_ENVIRONMENT_NAME=previous;
  }
});

test("the renewal job uses its injected repository and does not deliver during a sandbox preview", async () => {
  const { NestFactory } = await import("@nestjs/core");
  const { Module } = await import("@nestjs/common");
  const { WHATSAPP_RENEWAL } = await import("../../domain/ports/whatsapp-renewal.port.js");
  const { EMAIL_SENDER_PORT } = await import("../../domain/ports/email-sender.port.js");
  const activity: string[] = [];
  @Module({ providers: [
    WhatsAppRenewalJob,
    { provide: WHATSAPP_RENEWAL, useValue: {
      candidates: async () => { activity.push("preview"); return []; },
      claim: async () => { activity.push("claim"); },
    } },
    { provide: EMAIL_SENDER_PORT, useValue: { send: async () => { activity.push("send"); } } },
  ] })
  class RenewalFixture {}
  const saved = process.env.RAILWAY_ENVIRONMENT_NAME;
  process.env.RAILWAY_ENVIRONMENT_NAME = "sandbox";
  try {
    const app = await NestFactory.createApplicationContext(RenewalFixture, { logger: false, abortOnError: false });
    await app.close();
    assert.deepEqual(activity, ["preview"]);
  } finally {
    if (saved === undefined) delete process.env.RAILWAY_ENVIRONMENT_NAME;
    else process.env.RAILWAY_ENVIRONMENT_NAME = saved;
  }
});
