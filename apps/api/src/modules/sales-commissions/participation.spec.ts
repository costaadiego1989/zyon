import { test } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
const db = new PrismaClient({ datasourceUrl:"postgresql://postgres:saleslocal@127.0.0.1:15642/sales_local" });
import { firstSeller,creditedResponse } from "./participation.js";
test("SALES-06 Autoria comercial", async () => {
  const merchantId=crypto.randomUUID(),sellerId=crypto.randomUUID();
  const data={merchantId,sellerId,sessionId:"checkout",acceptedAt:new Date(1000),messageId:"first"};
  try {
    await db.salesParticipation.createMany({data:[data,{...data,messageId:"second",acceptedAt:new Date(1500),sellerId:"late"}]});
    assert.equal(await firstSeller(db,merchantId,"checkout",new Date(2000)),sellerId);
    assert.equal(await firstSeller(db,merchantId,"checkout",new Date(1000)),null);
    assert.equal(await firstSeller(db,merchantId,"new",new Date(3000)),null);
    assert.equal(await firstSeller(db,"other","checkout",new Date(3000)),null);
    for(const status of ["queued","unknown","failed"])assert.equal(creditedResponse(status,false),false);
    assert.equal(creditedResponse("accepted",true),false);
    assert.equal(creditedResponse("accepted",false),true);
  } finally {await db.salesParticipation.deleteMany({where:{merchantId}});await db.$disconnect()}
});
