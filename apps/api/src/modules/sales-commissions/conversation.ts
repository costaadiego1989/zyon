import type { Prisma } from "@prisma/client";
import {readPolicy} from "./settings.js";
import {firstSeller} from "./participation.js";
import {commission} from "./amount.js";
import {assertPaymentAmount,type PaymentAmountBreakdown} from "../payment/domain/payment-amount.js";

export async function conversationSale(tx:Prisma.TransactionClient,merchantId:string,whatsappSessionId:string,userId:string){
  const policy=await readPolicy(tx,merchantId);
  if(!policy.enabled)return null;
  if(policy.mode==="traditional")return {owner:"rotation",estimatedCents:null};
  const session=await tx.whatsAppSession.findFirst({where:{merchantId,id:whatsappSessionId}});
  const sessionId=session?.checkoutSessionId;
  if(!sessionId||session?.postSaleContext)return null;
  const sale=await tx.salesAttribution.findFirst({where:{merchantId,sessionId},orderBy:{createdAt:"desc"}});
  if(sale)return {owner:sale.sellerId===userId?"self":sale.sellerId?"other":"none",estimatedCents:null};
  const seller=await firstSeller(tx,merchantId,sessionId,new Date());
  const owner=seller===userId?"self":seller?"other":"none";
  const member=policy.members.find(m=>m.id===userId&&!m.paused);
  const payment=owner==="self"&&member?await tx.paymentIntent.findFirst({where:{merchantId,sessionId,status:"pending",currency:"BRL"},orderBy:{createdAt:"desc"}}):null;
  let estimatedCents:number|null=null;
  if(payment?.amountBreakdown&&member){
    const b=payment.amountBreakdown as unknown as PaymentAmountBreakdown;
    try{assertPaymentAmount(b,payment.amountCents,"BRL");estimatedCents=commission(b.itemsSubtotalCents-b.discountCents-(b.cashbackCents??0),member.rateBps??policy.rateBps)}
    catch{estimatedCents=null}
  }
  return {owner,estimatedCents};
}