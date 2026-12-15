import { ForbiddenException } from "@nestjs/common";
import type { PrismaClient } from "@prisma/client";
import {salesReport,type Query} from "./report.js";
import {readPolicy} from "./settings.js";

export async function statement(db:PrismaClient,merchantId:string,userId:string,query:Query){
  const sellers=await db.merchantTeamMember.findMany({where:{merchantId,role:"SELLER",user:{merchantId,disabledAt:null,role:"seller"}},select:{userId:true}});
  const active=new Set(sellers.map(x=>x.userId));
  if(!active.has(userId))throw new ForbiddenException("seller_required");
  const policy=await readPolicy(db,merchantId);
  const state=await db.salesRotationState.findUnique({where:{merchantId}});
  const start=policy.members.findIndex(m=>m.id===state?.lastSellerId)+1;
  const queue=[...policy.members.slice(start),...policy.members.slice(0,start)].filter(m=>active.has(m.id)&&!m.paused);
  const position=queue.findIndex(m=>m.id===userId)+1;
  return {...await salesReport(db,merchantId,{...query,sellerId:userId}),position:policy.enabled&&position?position:null};
}