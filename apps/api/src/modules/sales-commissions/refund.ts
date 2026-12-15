import type { Prisma,SalesAttribution } from "@prisma/client";
import {commission} from "./amount.js";
import {lockSales} from "./posting.js";
export function merchandiseRefund(amount:number,freight:number,returned:number,units:number){
  if(!Number.isSafeInteger(units)||units<=0||returned<1||returned>units)throw new RangeError("refund_quantity_unknown");
  return Math.max(0,amount-Math.floor(freight*returned/units));
}
/** All providers feed one cumulative amount per order, even when two report the same refund. */
export async function adjust(tx:Prisma.TransactionClient,sale:SalesAttribution,cumulative:number,occurredAt:Date,reason:"refund"|"loss"){
  const {merchantId,orderId,sellerId}=sale;
  if(!sellerId)return;
  await lockSales(tx,merchantId);
  const previous=await tx.salesCommissionEntry.aggregate({where:{merchantId,orderId,amountCents:{lt:0}},_sum:{amountCents:true}});
  const total=Math.min(sale.creditCents,commission(Math.min(cumulative,sale.baseCents),sale.rateBps));
  const difference=total+(previous._sum.amountCents??0);
  if(difference>0)await tx.salesCommissionEntry.create({data:{merchantId,orderId,sellerId,occurredAt,movement:reason+":"+total,amountCents:-difference}});
}