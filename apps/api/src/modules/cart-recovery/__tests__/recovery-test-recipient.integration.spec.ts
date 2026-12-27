import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { RecoveryTestRecipientService } from "../application/services/recovery-test-recipient.service.js";

test("test delivery uses the verified recipient for this store and refuses a completed session", async () => {
  const url = new URL(process.env.MARKETING_TEST_DATABASE_URL!);
  if (url.hostname !== "127.0.0.1" || !url.pathname.includes("test")) throw Error("test_db_only");
  const db = new PrismaClient({ datasourceUrl:url.href });
  const merchantId=randomUUID(),sessionId=randomUUID(),globalUserId=randomUUID(),email=globalUserId+"@example.test";
  const phone="5511"+String(Date.now()).slice(-9);
  const scope={merchantId,sessionId};
  let allowed=true;
  const policy = new RecoveryTestRecipientService(db, {
    canContact: async (s: {merchantId:string;globalUserId:string}) => allowed &&
      s.merchantId===merchantId && s.globalUserId===globalUserId,
  } as never);
  const now=new Date();
  try {
    await db.merchant.create({ data:{id:merchantId,name:"QA only"} });
    await db.buyerAccount.create({data:{globalUserId,email,displayName:"QA only"}});
    await db.checkoutSession.create({data:{...scope,globalUserId,conversationId:randomUUID(),cart:{items:[{}]},createdAt:now,updatedAt:now}});
    assert.equal(await policy.allowed(merchantId,sessionId,"whatsapp",phone),false);
    await db.buyerVerifiedPhone.create({data:{phone,buyerId:globalUserId,verificationId:randomUUID()}});
    assert.equal(await policy.allowed(merchantId,sessionId,"whatsapp","+"+phone),true);
    assert.equal(await policy.allowed(merchantId,sessionId,"email",email),true);
    assert.equal(await policy.allowed(randomUUID(),sessionId,"email",email),false);
    assert.equal(await policy.allowed(merchantId,sessionId,"email","other@example.test"),false);
    allowed=false;
    assert.equal(await policy.allowed(merchantId,sessionId,"whatsapp",phone),false);
    allowed=true;
    await db.completedOrder.create({data:{...scope,externalOrderId:randomUUID(),orderTotal:"10",currency:"BRL",completedAt:now}});
    assert.equal(await policy.allowed(merchantId,sessionId,"email",email),false);
  } finally {
    await db.completedOrder.deleteMany({where:scope});
    await db.checkoutSession.deleteMany({where:scope});
    await db.buyerVerifiedPhone.deleteMany({where:{buyerId:globalUserId}});
    await db.buyerAccount.deleteMany({where:{globalUserId}});
    await db.merchant.deleteMany({where:{id:merchantId}});
    await db.$disconnect();
  }
});
