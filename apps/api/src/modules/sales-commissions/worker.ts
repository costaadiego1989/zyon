import { Inject, Injectable, Logger } from "@nestjs/common";
import type { PrismaClient, PaymentIntent } from "@prisma/client";
import { DOMAIN_EVENT_BUS, type DomainEventBus } from "../../shared/events/domain-event-bus.port.js";
import { PRISMA_CLIENT } from "../../shared/persistence/persistence.module.js";
import { firstSeller } from "./participation.js";
import { eligibleBase } from "./eligibility.js";
import { commission } from "./amount.js";
import { lockSales,postSale } from "./posting.js";
import { adjust,merchandiseRefund } from "./refund.js";
import { dispute } from "./dispute.js";
import type { Member,Policy } from "./settings.js";

function approvalTime(p:PaymentIntent,completedAt:Date) {
  const history=Array.isArray(p.statusHistory)?p.statusHistory as {status:string;occurredAt:string}[]:[];
  const time=history.find(x=>x?.status==="approved")?.occurredAt;
  if(!time)return p.status==="approved"?completedAt:null;
  const date=new Date(time);
  return Number.isFinite(+date)?date:null;
}

@Injectable()
export class SalesWorker {
  private timer?:ReturnType<typeof setInterval>;
  private running=false;
  private readonly log=new Logger(SalesWorker.name);
  constructor(@Inject(PRISMA_CLIENT) private readonly db:PrismaClient,@Inject(DOMAIN_EVENT_BUS) private readonly bus:DomainEventBus){}
  onModuleInit(){
    this.bus.subscribe("order.completed",async event=>{
      const payload=event.payload as Record<string,unknown>;
      if(!event.merchantId||typeof payload?.payment_intent_id!=="string")return;
      try{await this.process(event.merchantId)}
      catch{this.log.error("sales_order_retry");throw new Error("sales_order_retry")}
    },"sales.commissions.v1");
    this.timer=setInterval(()=>void this.sweep(),60000);
    this.timer.unref();
  }
  onModuleDestroy(){clearInterval(this.timer)}
  private async sweep(){
    if(this.running)return;
    this.running=true;
    try{
      const shops=await this.db.salesRotationConfig.findMany({distinct:["merchantId"],select:{merchantId:true},where:{enabled:true}});
      for(const {merchantId} of shops){
        try{await this.process(merchantId);await this.reconcile(merchantId)}
        catch{this.log.error("sales_reconciliation_retry")}
      }
    }catch{this.log.error("sales_sweep_retry")}finally{this.running=false}
  }
  private async process(merchantId:string){
    const first=await this.db.salesRotationConfig.findFirst({where:{merchantId,enabled:true},orderBy:{version:"asc"}});
    if(!first)return;
    await this.db.$transaction(async tx=>{
      await lockSales(tx,merchantId);
      const orders=await tx.$queryRaw<{id:string}[]>`
        SELECT o.id FROM completed_orders o JOIN payment_intents p
          ON p.merchant_id=o.merchant_id AND p.session_id=o.session_id AND p.provider_payment_id=o.external_order_id
        WHERE o.merchant_id=${merchantId} AND o.completed_at >= ${first.effectiveAt} AND o.currency='BRL'
          AND p.approved_amount_cents=p.amount_cents AND p.amount_breakdown IS NOT NULL
          AND p.status IN ('approved','refunded','chargeback_pending','chargeback_disputed','chargeback_won','chargeback_lost')
          AND NOT EXISTS (SELECT 1 FROM sales_attributions a WHERE a.merchant_id=o.merchant_id AND a.order_id=o.external_order_id)
        ORDER BY o.completed_at,o.id`;
      if(!orders.length)return;
      const members=await tx.merchantTeamMember.findMany({where:{merchantId,role:"SELLER",user:{merchantId,role:"seller",disabledAt:null}},select:{userId:true}});
      const active=new Set(members.map(m=>m.userId));
      let count=0;
      for(const {id} of orders){
        const order=await tx.completedOrder.findUniqueOrThrow({where:{id,merchantId}});
        const {sessionId,externalOrderId:orderId}=order;
        const payment=await tx.paymentIntent.findFirst({where:{merchantId,sessionId,providerPaymentId:orderId,marketplaceFunding:null}});
        if(!payment)continue;
        const paidAt=approvalTime(payment,order.completedAt);
        if(!paidAt||paidAt<first.effectiveAt)continue;
        const config=await tx.salesRotationConfig.findFirst({where:{merchantId,effectiveAt:{lte:paidAt}},orderBy:{version:"desc"}});
        if(!config?.enabled)continue;
        const baseCents=eligibleBase(order,{...payment,status:"approved"},config.effectiveAt);
        if(baseCents===null){this.log.warn("sales_amount_unverified");continue}
        const assistantId=await firstSeller(tx,merchantId,sessionId,paidAt);
        const policy:Policy={...config,mode:config.mode==="hybrid"?"hybrid":"traditional",members:config.members as Member[]};
        await postSale(tx,{merchantId,orderId,sessionId,paidAt,baseCents,assistantId},policy,active,commission);
        if(++count===50)break;
      }
    },{timeout:30000});
  }
  async reconcile(merchantId:string){
    const candidates=await this.db.$queryRaw<{order_id:string}[]>`
      SELECT a.order_id FROM sales_attributions a JOIN payment_intents p
        ON p.merchant_id=a.merchant_id AND p.provider_payment_id=a.order_id AND p.session_id=a.session_id
      WHERE a.merchant_id=${merchantId} AND a.seller_id IS NOT NULL AND
        (a.disputed OR p.status IN ('refunded','chargeback_pending','chargeback_disputed','chargeback_lost')
          OR EXISTS (SELECT 1 FROM returns r JOIN return_refunds f ON f.return_id=r.id
            WHERE r.merchant_id=a.merchant_id AND r.order_id=a.order_id AND f.status='COMPLETED'))`;
    for(const {order_id:orderId} of candidates)await this.db.$transaction(async tx=>{
      await lockSales(tx,merchantId);
      const sale=await tx.salesAttribution.findUniqueOrThrow({where:{merchantId_orderId:{merchantId,orderId}}});
      if(!sale.sessionId)return;
      const where={merchantId,sessionId:sale.sessionId};
      const payment=await tx.paymentIntent.findFirstOrThrow({where:{...where,providerPaymentId:orderId}});
      const order=await tx.completedOrder.findFirstOrThrow({where:{...where,externalOrderId:orderId}});
      const refunds=await tx.returnRefund.findMany({where:{status:"COMPLETED",processedAt:{not:null},return:{merchantId,orderId}},
        include:{return:{include:{items:true}}},orderBy:[{processedAt:"asc"},{id:"asc"}]});
      const lines=Array.isArray(order.lineItemsJson)?order.lineItemsJson as {quantity:number}[]:[];
      const units=lines.reduce((sum,x)=>sum+x.quantity,0);
      let total=0,returned=0;
      for(const r of refunds){
        const qty=r.return.items.reduce((n,i)=>n+i.quantity,0);
        if(!qty||!units||r.paymentIntentId&&r.paymentIntentId!==payment.id)continue;
        returned+=qty;
        total+=merchandiseRefund(r.amountInCents,order.shippingCents??0,qty,units);
        await adjust(tx,sale,returned>=units?sale.baseCents:total,r.processedAt!,"refund");
      }
      if(payment.status==="refunded"&&!refunds.length)await adjust(tx,sale,sale.baseCents,payment.updatedAt,"refund");
      await dispute(tx,sale,payment.status,payment.updatedAt);
    });
  }
}