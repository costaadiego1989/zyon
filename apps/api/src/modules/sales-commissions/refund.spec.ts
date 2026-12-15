import { test } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
const db = new PrismaClient({ datasourceUrl:"postgresql://postgres:saleslocal@127.0.0.1:15642/sales_local" });
import {adjust,merchandiseRefund} from "./refund.js";
test("SALES-11 Ajustes financeiros", async () => {
  const merchantId=crypto.randomUUID(),orderId="r",sellerId="s";
  const sale=await db.salesAttribution.create({data:{merchantId,orderId,sellerId,version:1,origin:"rotation",baseCents:25000,creditCents:1000,rateBps:400,createdAt:new Date(10)}});
  try{
    await db.salesRotationState.create({data:{merchantId,lastSellerId:"s"}});
    const apply=(value:number)=>db.$transaction(tx=>adjust(tx,sale,value,new Date(100),"refund"));
    assert.equal(merchandiseRefund(11500,1500,1,1),10000);
    assert.equal(merchandiseRefund(1500,1500,1,1),0);
    await Promise.all([apply(10000),apply(10000)]);
    assert.deepEqual((await db.salesCommissionEntry.findMany({where:{merchantId}})).map(x=>[x.amountCents,x.occurredAt.getTime()]),[[-400,100]]);
    await apply(50000);await apply(25000);
    assert.equal((await db.salesCommissionEntry.aggregate({where:{merchantId},_sum:{amountCents:true}}))._sum.amountCents,-1000);
    assert.equal((await db.salesRotationState.findUniqueOrThrow({where:{merchantId}})).lastSellerId,"s");
  }finally{await db.salesRotationState.deleteMany({where:{merchantId}});await db.salesCommissionEntry.deleteMany({where:{merchantId}});await db.salesAttribution.deleteMany({where:{merchantId}});await db.$disconnect()}
});
