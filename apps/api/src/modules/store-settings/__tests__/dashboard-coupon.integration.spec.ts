import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { StoreSettingsController } from "../presentation/http/store-settings.controller.js";

test("XSL-04 rejects stale and foreign coupons without overwriting saved settings", { skip:process.env.AACP_RUN_PRISMA_TESTS !== "1" }, async () => {
 const url=new URL(process.env.DATABASE_URL!);
 assert.equal(url.hostname,"127.0.0.1");
 assert.equal(url.pathname,"/dashboard_optimization");
 const db=new PrismaClient();
 const mid=randomUUID(), other=randomUUID();
 const controller=new StoreSettingsController(null!,null!,null!,null!,null!,db);
 const req={user:{merchantId:mid,role:"owner"}};
 const discount={enabled:true,percent:10,mode:"coupon" as const,couponCode:"SAVE"};
 try {
  for(const merchantId of [mid,other]){
   await db.merchant.create({data:{id:merchantId,name:"Synthetic"}});
   await db.coupon.create({data:{id:merchantId,merchantId,code:"SAVE",discountType:"percent",discountValue:10,startsAt:new Date(0)}});
  }
  await controller.updateCrossSellConfig(req,{enabled:true,strategies:["same_category"],discount});
  const saved=await controller.getCrossSellConfig(req);
  assert.equal(saved.discount.couponCode,"SAVE");
  for(const update of [{endsAt:new Date(1)},{endsAt:null,maxUsages:1,usagesCount:1},{maxUsages:null,status:"inactive"},{status:"active",startsAt:new Date("2099-01-01")}]){
   await db.coupon.update({where:{id:mid},data:update});
   await assert.rejects(controller.updateCrossSellConfig(req,{discount:{...discount,percent:15}}),/cross_sell_coupon_unavailable/);
   assert.deepEqual(await controller.getCrossSellConfig(req),saved);
  }
 } finally {
  await db.coupon.deleteMany({where:{merchantId:{in:[mid,other]}}});
  await db.merchant.deleteMany({where:{id:{in:[mid,other]}}});
  await db.$disconnect();
 }
});
