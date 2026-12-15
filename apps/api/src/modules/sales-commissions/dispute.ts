import type { Prisma,SalesAttribution } from "@prisma/client";
import {adjust} from "./refund.js";
export async function dispute(tx:Prisma.TransactionClient,sale:SalesAttribution,status:string,at:Date){
  const {merchantId,orderId}=sale;
  const disputed=status==="chargeback_pending"||status==="chargeback_disputed";
  await tx.salesAttribution.updateMany({where:{merchantId,orderId,disputed:!disputed},data:{disputed}});
  if(status==="chargeback_lost")await adjust(tx,sale,sale.baseCents,at,"loss");
}