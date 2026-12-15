import type { Prisma } from "@prisma/client";
import type { Policy } from "./settings.js";
import { rotate } from "./rotation.js";

type Sale={merchantId:string;orderId:string;sessionId:string;paidAt:Date;baseCents:number;assistantId:string|null};
export async function lockSales(tx:Prisma.TransactionClient,merchantId:string){
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"sales:"+merchantId},0))`;
}
export async function postSale(tx:Prisma.TransactionClient,sale:Sale,policy:Policy,active:Set<string>,calculate:(base:number,rate:number)=>number){
  const {merchantId,orderId,sessionId,paidAt,baseCents,assistantId}=sale;
  if(!policy.enabled)return;
  await lockSales(tx,merchantId);
  const previous=await tx.salesAttribution.findUnique({where:{merchantId_orderId:{merchantId,orderId}}});
  if(previous)return previous;
  const state=await tx.salesRotationState.findUnique({where:{merchantId}});
  const {sellerId,origin,rateBps,last}=rotate(policy,active,state?.lastSellerId??null,assistantId);
  const creditCents=sellerId?calculate(baseCents,rateBps):0;
  const result=await tx.salesAttribution.create({data:{merchantId,orderId,sessionId,sellerId,assistantId,origin,rateBps,creditCents,baseCents,version:policy.version,createdAt:paidAt}});
  if(sellerId){
    await tx.salesCommissionEntry.create({data:{merchantId,orderId,sellerId,movement:"credit",amountCents:creditCents,occurredAt:paidAt}});
    if(origin==="rotation")await tx.salesRotationState.upsert({where:{merchantId},create:{merchantId,lastSellerId:last},update:{lastSellerId:last}});
  }
  return result;
}