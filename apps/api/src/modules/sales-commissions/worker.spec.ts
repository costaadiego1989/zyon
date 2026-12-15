import { test } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
const db = new PrismaClient({ datasourceUrl:"postgresql://postgres:saleslocal@127.0.0.1:15642/sales_local" });
import {SalesWorker} from "./worker.js";
test("SALES-13 Recuperação de falhas", async () => {
  const merchantId=crypto.randomUUID(),sessionId=crypto.randomUUID(),sellerId=crypto.randomUUID(),paid=new Date();
  await db.merchant.create({data:{id:merchantId,name:"Local worker"}});
  const handlers=new Map<string,(e:any)=>Promise<void>>();
  const worker=new SalesWorker(db,{subscribe:(key:string,fn:any)=>handlers.set(key,fn)} as never);
  worker.onModuleInit();
  try{
    await db.merchantUser.create({data:{merchantId,id:sellerId,email:"s@example.invalid",role:"seller"}});
    await db.merchantTeamMember.create({data:{merchantId,userId:sellerId,role:"SELLER"}});
    await db.salesRotationConfig.create({data:{merchantId,version:1,mode:"traditional",enabled:true,effectiveAt:new Date(+paid-1000),members:[{id:sellerId,paused:false}],rateBps:400}});
    await db.checkoutSession.create({data:{merchantId,sessionId,globalUserId:"u",conversationId:"c",cart:{},createdAt:paid,updatedAt:paid}});
    const id=crypto.randomUUID();
    const payment=await db.paymentIntent.create({data:{id,merchantId,sessionId,providerPaymentId:id,idempotencyKey:id,method:"pix",status:"approved",approvedAmountCents:10000,amountCents:10000,currency:"BRL",amountBreakdown:{version:1,currency:"BRL",itemsSubtotalCents:10000,shippingCents:0,platformFeeCents:0,discountCents:0,totalCents:10000}}});
    await db.completedOrder.create({data:{merchantId,sessionId,externalOrderId:id,orderTotal:100,currency:"BRL",completedAt:paid}});
    const run=()=>handlers.get("order.completed")!({merchantId,payload:{external_order_id:id,session_id:sessionId,payment_intent_id:id}});
    await db.salesCommissionEntry.create({data:{merchantId,orderId:id,sellerId,movement:"credit",amountCents:400,occurredAt:paid}});
    await assert.rejects(run());
    assert.equal(await db.completedOrder.count({where:{merchantId}}),1);
    assert.equal(await db.salesAttribution.count({where:{merchantId}}),0);
    await db.salesCommissionEntry.deleteMany({where:{merchantId}});
    await run();await run();
    assert.deepEqual((await db.salesCommissionEntry.findMany({where:{merchantId}})).map(r=>r.amountCents),[400]);
    await db.paymentIntent.update({where:{id:payment.id},data:{status:"refunded"}});
    await worker.reconcile(merchantId);await worker.reconcile(merchantId);
    assert.equal((await db.salesCommissionEntry.aggregate({where:{merchantId},_sum:{amountCents:true}}))._sum.amountCents,0);
  }finally{
    worker.onModuleDestroy();
    for(const table of [db.salesCommissionEntry,db.salesAttribution,db.salesRotationConfig,db.salesRotationState,db.completedOrder,db.paymentIntent,db.checkoutSession,db.merchantUser] as any[])await table.deleteMany({where:{merchantId}});
    await db.merchant.delete({where:{id:merchantId}});await db.$disconnect();
  }
});
