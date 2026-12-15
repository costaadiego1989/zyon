import type { PaymentIntent } from "@prisma/client";
import { assertPaymentAmount,orderTotalCents,type PaymentAmountBreakdown } from "../payment/domain/payment-amount.js";
type Order={merchantId:string;externalOrderId:string;sessionId:string;currency:string;completedAt:Date;orderTotal:unknown};
type Approval=Pick<PaymentIntent,"merchantId"|"providerPaymentId"|"sessionId"|"status"|"amountCents"|"approvedAmountCents"|"currency"|"amountBreakdown">;
export function eligibleBase(o:Order,p:Approval|null,activation:Date){
  if(!p||o.completedAt<activation||o.currency!=="BRL"||o.currency!==p.currency||o.merchantId!==p.merchantId||
    o.sessionId!==p.sessionId||o.externalOrderId!==p.providerPaymentId||p.status!=="approved"||
    p.amountCents!==p.approvedAmountCents||!p.amountBreakdown)return null;
  const b=p.amountBreakdown as unknown as PaymentAmountBreakdown;
  try {assertPaymentAmount(b,p.amountCents,o.currency)}catch{return null}
  if(orderTotalCents(b,p.amountCents)!==Math.round(Number(o.orderTotal)*100))return null;
  return b.itemsSubtotalCents-b.discountCents-(b.cashbackCents??0);
}