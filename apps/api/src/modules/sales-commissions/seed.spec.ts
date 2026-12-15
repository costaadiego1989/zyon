import { test } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
const db = new PrismaClient({ datasourceUrl:"postgresql://postgres:saleslocal@127.0.0.1:15642/sales_local" });
import {seed} from "./seed.js";
import {salesReport} from "./report.js";
const url="postgresql://postgres:saleslocal@127.0.0.1:15642/sales_local";
test("SALES-20 Simulação Athom", async () => {
  const batch="test"+Date.now();
  const id="athom-preview-"+batch;
  await assert.rejects(seed("postgresql://example.invalid/sales_local",batch),/local_only/);
  await assert.rejects(seed(url,"../athom"),/invalid_batch/);
  try {
    await seed(url,batch);await seed(url,batch);
    assert.equal(await db.merchantUser.count({where:{merchantId:id}}),0);
    assert.equal(await db.completedOrder.count({where:{merchantId:id}}),0);
    assert.equal(await db.outboxMessage.count({where:{merchantId:id}}),0);
    const report=await salesReport(db,id,{from:"2026-12-01",to:"2026-12-31"});
    assert.equal(report.rows.length,3);
    assert.equal(report.details.length,4);
    assert.deepEqual(report.details.reverse().map(d=>d.sellerId),["Ana","Carla","Bruno","Carla"]);
    assert.equal(report.rows.reduce((sum,x)=>sum+x.balance,0),8000);
  }finally{
    await seed(url,batch,true);
    assert.equal(await db.salesAttribution.count({where:{merchantId:id}}),0);
    assert.equal(await db.salesCommissionEntry.count({where:{merchantId:id}}),0);
    await db.$disconnect();
  }
});
