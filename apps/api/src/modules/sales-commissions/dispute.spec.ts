import { test } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
const db = new PrismaClient({ datasourceUrl:"postgresql://postgres:saleslocal@127.0.0.1:15642/sales_local" });
import {dispute} from "./dispute.js";
test("SALES-12 Contestação", async () => {
  const merchantId=crypto.randomUUID(),orderId="d";
  const sale=await db.salesAttribution.create({data:{merchantId,orderId,sellerId:"s",version:1,origin:"rotation",baseCents:25000,creditCents:1000,rateBps:400,createdAt:new Date()}});
  try{
    for(const status of ["chargeback_pending","chargeback_disputed","chargeback_won","chargeback_lost","chargeback_lost"]){
      await db.$transaction(tx=>dispute(tx,sale,status,new Date()));
      assert.equal((await db.salesAttribution.findFirstOrThrow({where:{merchantId}})).disputed,["chargeback_pending","chargeback_disputed"].includes(status));
      assert.deepEqual((await db.salesCommissionEntry.findMany({where:{merchantId}})).map(x=>x.amountCents),status==="chargeback_lost"?[-1000]:[]);
    }
  }finally{await db.salesCommissionEntry.deleteMany({where:{merchantId}});await db.salesAttribution.deleteMany({where:{merchantId}});await db.$disconnect()}
});
