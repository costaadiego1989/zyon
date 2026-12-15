import { test } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
const db = new PrismaClient({ datasourceUrl:"postgresql://postgres:saleslocal@127.0.0.1:15642/sales_local" });
import {statement} from "./statement.js";
test("SALES-15 Extrato individual", async () => {
  const merchantId=crypto.randomUUID(),sellerId=crypto.randomUUID(),other=crypto.randomUUID(),at=new Date();
  try{
    await db.merchant.create({data:{id:merchantId,name:"local"}});
    for(const id of [sellerId,other]){
      await db.merchantUser.create({data:{id,merchantId,role:"seller",email:id+"@example.invalid"}});
      await db.merchantTeamMember.create({data:{merchantId,userId:id,role:"SELLER"}});
      await db.salesAttribution.create({data:{merchantId,sellerId:id,orderId:id,version:1,origin:"rotation",rateBps:400,creditCents:500,baseCents:12500,createdAt:at}});
      await db.salesCommissionEntry.create({data:{merchantId,sellerId:id,orderId:id,movement:"credit",amountCents:500,occurredAt:at}});
    }
    await db.salesRotationConfig.create({data:{merchantId,version:1,enabled:true,mode:"hybrid",rateBps:400,members:[other,sellerId].map(id=>({id,paused:false}))}});
    const report=await statement(db,merchantId,sellerId,{sellerId:other});
    assert.equal(report.position,2);
    assert.deepEqual(report.details.map(x=>x.orderId),[sellerId]);
    assert.equal(JSON.stringify(report).includes(other),false);
    await assert.rejects(statement(db,"another",sellerId,{}));
  }finally{
    for(const table of [db.salesAttribution,db.salesRotationConfig,db.salesCommissionEntry,db.merchantUser] as any[])await table.deleteMany({where:{merchantId}});
    await db.merchant.delete({where:{id:merchantId}});await db.$disconnect();
  }
});
