import { test } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
const db = new PrismaClient({ datasourceUrl:"postgresql://postgres:saleslocal@127.0.0.1:15642/sales_local" });
import {salesReport} from "./report.js";
test("SALES-14 Relatório financeiro", async () => {
  const merchantId=crypto.randomUUID(),sellerId="ana",orderId="order",at=new Date("2026-12-15T12:00:00Z");
  try{
    await db.salesAttribution.create({data:{merchantId,sellerId,orderId,sessionId:"s",assistantId:sellerId,createdAt:at,rateBps:400,creditCents:1000,origin:"assisted",baseCents:25000,version:1}});
    await db.salesParticipation.createMany({data:["s","t"].map(sessionId=>({merchantId,sellerId,sessionId,messageId:sessionId,acceptedAt:at}))});
    await db.salesCommissionEntry.createMany({data:[{merchantId,sellerId,orderId,movement:"credit",amountCents:1000,occurredAt:at},{merchantId,sellerId,orderId,movement:"refund:400",amountCents:-400,occurredAt:new Date("2026-12-16T14:00:00Z")}]});
    const period={from:"2026-12-15",to:"2026-12-16"};
    const report=await salesReport(db,merchantId,period);
    assert.deepEqual(report.rows[0],{sellerId,label:"ana",count:1,assisted:1,rotation:0,baseCents:25000,creditCents:1000,adjustments:-400,balance:600,average:25000,conversion:50});
    assert.equal(report.details.length,2);
    assert.equal((await salesReport(db,merchantId,{...period,from:"2026-12-16"})).rows[0].balance,-400);
    assert.deepEqual((await salesReport(db,merchantId,{...period,sellerId:"else"})).details,[]);
  }finally{
    await db.salesCommissionEntry.deleteMany({where:{merchantId}});await db.salesAttribution.deleteMany({where:{merchantId}});
    await db.salesParticipation.deleteMany({where:{merchantId}});await db.$disconnect();
  }
});
