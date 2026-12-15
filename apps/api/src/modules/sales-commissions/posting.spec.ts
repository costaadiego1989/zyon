import { test } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
const db = new PrismaClient({ datasourceUrl:"postgresql://postgres:saleslocal@127.0.0.1:15642/sales_local" });
import {postSale} from "./posting.js";
test("SALES-09 Lançamento transacional", async () => {
  const merchantId=crypto.randomUUID(),paidAt=new Date();
  const policy={version:1,enabled:true,rateBps:400,mode:"traditional" as const,members:["a","b","c"].map(id=>({id,paused:false}))};
  const sale=(orderId:string)=>db.$transaction(tx=>postSale(tx,{merchantId,orderId,sessionId:orderId,paidAt,baseCents:25000,assistantId:null},policy,new Set(["a","b","c"]),()=>1000));
  try{
    await Promise.all(["first","second","first"].map(sale));
    const rows=await db.salesAttribution.findMany({where:{merchantId}});
    assert.deepEqual(rows.map(x=>x.sellerId).sort(),["a","b"]);
    assert.equal(await db.salesCommissionEntry.count({where:{merchantId,amountCents:1000}}),2);
    assert.equal((await db.salesRotationState.findUniqueOrThrow({where:{merchantId}})).lastSellerId,"b");
    await assert.rejects(db.$transaction(async tx=>{await postSale(tx,{merchantId,orderId:"rollback",sessionId:"s",paidAt,baseCents:100,assistantId:null},policy,new Set(["c"]),()=>4);throw new Error("rollback")}),/rollback/);
    assert.equal(await db.salesAttribution.count({where:{merchantId}}),2);
    assert.equal((await db.salesRotationState.findUniqueOrThrow({where:{merchantId}})).lastSellerId,"b");
    const original=rows.find(r=>r.orderId==="first")!;
    const replay=(orderId:string,active:Set<string>)=>db.$transaction(tx=>postSale(tx,
      {merchantId,orderId,sessionId:orderId,paidAt,baseCents:10000,assistantId:"c"},
      {...policy,version:2,mode:"hybrid",rateBps:800},active,()=>800));
    assert.deepEqual(await replay("first",new Set(["c"])),original);
    const unassigned=await replay("none",new Set());
    assert.equal(unassigned?.sellerId,null);
    assert.equal(unassigned?.origin,"unassigned");
    assert.deepEqual(await replay("none",new Set(["c"])),unassigned);
    assert.equal(await db.salesCommissionEntry.count({where:{merchantId}}),2);
    assert.equal((await db.salesRotationState.findUniqueOrThrow({where:{merchantId}})).lastSellerId,"b");
  }finally{
    await db.salesCommissionEntry.deleteMany({where:{merchantId}});
    await db.salesAttribution.deleteMany({where:{merchantId}});
    await db.salesRotationState.deleteMany({where:{merchantId}});
    await db.$disconnect();
  }
});
