import { test } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
const db = new PrismaClient({ datasourceUrl:"postgresql://postgres:saleslocal@127.0.0.1:15642/sales_local" });
import {adjust} from "./refund.js";
import {dispute} from "./dispute.js";
test("SALES-12 Contestação", async () => {
  const merchantId=crypto.randomUUID(),orderId="d";
  const sale=await db.salesAttribution.create({data:{merchantId,orderId,sellerId:"s",version:1,origin:"rotation",baseCents:25000,creditCents:1000,rateBps:400,createdAt:new Date()}});
  try{
    await db.salesRotationState.create({data:{merchantId,lastSellerId:"s"}});
    await db.$transaction(tx=>adjust(tx,sale,10000,new Date(),"refund"));
    for(const status of ["chargeback_pending","chargeback_disputed","chargeback_won","chargeback_lost","chargeback_lost"]){
      await db.$transaction(tx=>dispute(tx,sale,status,new Date()));
      assert.equal((await db.salesAttribution.findFirstOrThrow({where:{merchantId}})).disputed,["chargeback_pending","chargeback_disputed"].includes(status));
      assert.deepEqual((await db.salesCommissionEntry.findMany({where:{merchantId}})).map(x=>x.amountCents).sort(),status==="chargeback_lost"?[-400,-600]:[-400]);
      assert.equal((await db.salesRotationState.findUniqueOrThrow({where:{merchantId}})).lastSellerId,"s");
    }
  }finally{await db.salesRotationState.deleteMany({where:{merchantId}});await db.salesCommissionEntry.deleteMany({where:{merchantId}});await db.salesAttribution.deleteMany({where:{merchantId}});await db.$disconnect()}
});
