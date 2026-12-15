import type { Prisma } from "@prisma/client";
import { readPolicy } from "./settings.js";
export function creditedResponse(status:string,postSale:boolean){
  return !postSale && ["accepted","delivered","read"].includes(status);
}
export async function recordParticipation(tx:Prisma.TransactionClient, merchantId:string, whatsappSessionId:string, sellerId:string, messageId:string, status:string){
  if(status==="failed"){
    // A delivery callback can arrive after the operator has handed the conversation back.
    const where={merchantId,messageId,sellerId};
    const entry=await tx.salesParticipation.findFirst({where,select:{sessionId:true}});
    if(entry&&!await tx.completedOrder.findFirst({where:{merchantId,sessionId:entry.sessionId},select:{id:true}})){
      await tx.salesParticipation.deleteMany({where});
    }
    return;
  }
  if (!creditedResponse(status,false))return;
  const policy=await readPolicy(tx,merchantId);
  if(!policy.enabled||!policy.members.some(m=>m.id===sellerId&&!m.paused))return;
  const session=await tx.whatsAppSession.findFirst({where:{id:whatsappSessionId,merchantId},select:{checkoutSessionId:true,postSaleContext:true}});
  const sessionId=session?.checkoutSessionId;
  if(!sessionId||!creditedResponse(status,Boolean(session?.postSaleContext)))return;
  if(await tx.completedOrder.findFirst({where:{merchantId,sessionId},select:{id:true}}))return;
  await tx.salesParticipation.createMany({data:[{merchantId,sessionId,sellerId,messageId,acceptedAt:new Date()}],skipDuplicates:true});
}
export async function firstSeller(tx:Prisma.TransactionClient,merchantId:string,sessionId:string,paidAt:Date){
  const last=await tx.completedOrder.findFirst({where:{merchantId,sessionId,completedAt:{lt:paidAt}},orderBy:{completedAt:"desc"},select:{completedAt:true}});
  const row=await tx.salesParticipation.findFirst({where:{merchantId,sessionId,acceptedAt:{lt:paidAt,gt:last?.completedAt}},
    orderBy:[{acceptedAt:"asc"},{messageId:"asc"}]});
  return row?.sellerId??null;
}