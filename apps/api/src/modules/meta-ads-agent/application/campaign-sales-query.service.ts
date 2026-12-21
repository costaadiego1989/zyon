import type { PrismaClient, SalesJourneyPurchase } from "@prisma/client";
import type { MetaAdsAttributedOrder, MetaAdsCampaign, MetaAdsCampaignSalesPage, MetaAdsOrderAdOrigin } from "@zyon/shared-types";
import { MetaAdsError, type Clock, type CommerceContextPort, type MetaAdsRepository, type PaidOrderFact } from "../domain/types.js";
import { requireIdentifier } from "../domain/offer.js";
import { observationPeriod } from "../domain/daily-observation-calendar.js";
import { orderAdOrigin, unavailableOrigin } from "./services/order-ad-origin.js";
import { campaignRevenue, creditLine } from "./services/campaign-revenue.js";

interface Dependencies {
  repo: Pick<MetaAdsRepository,"read">;
  commerce: Pick<CommerceContextPort,"paidOrder"|"paidOrders">;
  journeys?: PrismaClient["salesJourneyPurchase"];
  timezone(merchantId:string,campaign?:MetaAdsCampaign,accountId?:string):Promise<string>;
  clock?: Clock;
}

const validFact = (f:PaidOrderFact,m:string) => f.merchantId===m && /^[A-Z]{3}$/.test(f.currency)
  && Number.isSafeInteger(f.paidCents) && f.paidCents>=0 && Number.isSafeInteger(f.refundedCents)
  && f.refundedCents>=0 && Number.isFinite(Date.parse(f.paidAt));

function validDate(day:unknown):day is string {
  return typeof day==="string" && /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(day))
    && new Date(day).toISOString().slice(0,10)===day;
}

export class CampaignSalesQueryService {
  private readonly clock:Clock;
  constructor(private readonly deps:Dependencies) { this.clock=deps.clock ?? (()=>new Date()); }

  async orderOrigin(merchantId:string,orderId:string):Promise<MetaAdsOrderAdOrigin> {
    requireIdentifier(merchantId);
    if (typeof orderId!=="string" || !orderId || orderId.length>200 || /[\x00-\x1f]/.test(orderId)) throw new MetaAdsError("order_id_invalid");
    let fact:PaidOrderFact|null;
    try { fact=await this.deps.commerce.paidOrder(merchantId,orderId); }
    catch { return unavailableOrigin(orderId); }
    if (!fact || fact.merchantId!==merchantId) throw new MetaAdsError("order_not_found",404);
    if (!validFact(fact,merchantId)) return unavailableOrigin(fact.orderId);
    try {
      const [state,frozen] = await Promise.all([
        this.deps.repo.read(merchantId),
        this.deps.journeys?.findUnique({where:{merchantId_orderId:{merchantId,orderId:fact.orderId}}}),
      ]);
      return orderAdOrigin(state,fact,frozen);
    } catch { return unavailableOrigin(fact.orderId); }
  }

  private query(input:Record<string,unknown>) {
    if (Object.keys(input).some(k=>!["since","until","page","adId","currency"].includes(k))) throw new MetaAdsError("request_fields_invalid");
    const {since,until,adId,currency} = input;
    if (adId!==undefined && (typeof adId!=="string" || !/^(?:\d{1,160}|unidentified)$/.test(adId))) {
      throw new MetaAdsError("invalid_identifier");
    }
    if (currency!==undefined && (typeof currency!=="string" || !/^[A-Z]{3}$/.test(currency))) {
      throw new MetaAdsError("request_fields_invalid");
    }
    const page = typeof input.page==="string" && /^\d+$/.test(input.page) ? Number(input.page) : input.page ?? 1;
    if (!validDate(since) || !validDate(until) || until<since || Date.parse(until)-Date.parse(since)>365*86400000) {
      throw new MetaAdsError("metrics_period_invalid");
    }
    if (typeof page!=="number" || !Number.isSafeInteger(page) || page<1) throw new MetaAdsError("invalid_page_size");
    return {since,until,page,adId,currency};
  }

  // An external campaign may never have been imported into the local campaign list.
  private async verifiedCampaign(merchantId:string, campaignId:string, accountId?:string, adId?:string, remoteId?:string|null) {
    const remoteCampaignId = remoteId ?? (/^existing-\d+$/.test(campaignId) ? campaignId.slice("existing-".length) : null);
    if (!this.deps.journeys || !accountId || !remoteCampaignId) return false;
    const expected = {accountId,campaignId,remoteCampaignId,...(adId && {adId,precision:"ad"})};
    const match = await this.deps.journeys.findFirst({
      where:{merchantId,frozenAt:{not:null},OR:["entryOrigin","creditedOrigin"].map(field=>({
        AND:Object.entries(expected).map(([key,value])=>({[field]:{path:[key],equals:value}})),
      }))},
      select:{orderId:true},
    });
    return !!match;
  }

  private async snapshots(merchantId:string, orderIds:string[]) {
    const byOrder = new Map<string,SalesJourneyPurchase>();
    if (this.deps.journeys) {
      for (let i=0; i<orderIds.length; i+=1000) {
        const rows = await this.deps.journeys.findMany({where:{merchantId,orderId:{in:orderIds.slice(i,i+1000)}}});
        for (const row of rows) byOrder.set(row.orderId,row);
      }
    }
    return byOrder;
  }

  async sales(merchantId:string,campaignId:string,input:Record<string,unknown>):Promise<MetaAdsCampaignSalesPage> {
    requireIdentifier(merchantId);
    requireIdentifier(campaignId);
    const query = this.query(input);
    const state = await this.deps.repo.read(merchantId);
    const campaign = Object.hasOwn(state.campaigns,campaignId) ? state.campaigns[campaignId] : undefined;
    const accountId = state.connection.account?.id;
    const adId = query.adId==="unidentified" ? undefined : query.adId;
    const knownAd = adId && accountId && campaign?.remoteAccountId===accountId && campaign.remoteAdIds.includes(adId);
    if (state.merchantId!==merchantId || campaign?.lifecycle?.state==="deleted_draft"
      || campaign?.remoteAccountId && accountId && campaign.remoteAccountId!==accountId
      || (!campaign || adId && !knownAd) && !await this.verifiedCampaign(merchantId,campaignId,accountId,adId,campaign?.remoteCampaignId)) {
      throw new MetaAdsError("campaign_not_found",404);
    }
    let timezone:string|null=null;
    const base = {campaignId,...query,dateBasis:"paidAt" as const,pageSize:10 as const,updatedAt:this.clock().toISOString()};
    const unavailable = ():MetaAdsCampaignSalesPage => ({...base,timezone,currency:null,status:"unavailable",paidOrders:null,
      confirmedRevenueCents:null,refundedCents:null,orders:[],pages:1,signalCounts:null,byAd:null,byCurrency:null});
    try {
      timezone = await this.deps.timezone(merchantId,campaign,accountId);
      const start = observationPeriod(query.since,timezone).startsAt;
      const end = observationPeriod(query.until,timezone).endsAt;
      const facts = await this.deps.commerce.paidOrders(merchantId,start,end);
      if (facts.some(f=>!validFact(f,merchantId))) return unavailable();
      // The payment adapter resolves both order aliases to the internal order id.
      const paid = new Map(facts.filter(f=>f.paid && Date.parse(f.paidAt)>=Date.parse(start) && Date.parse(f.paidAt)<Date.parse(end))
        .map(f=>[f.orderId,f]));
      const snapshots = await this.snapshots(merchantId,[...paid.keys()]);
      const orders:MetaAdsAttributedOrder[] = [];
      let adVerification:MetaAdsCampaignSalesPage["adVerification"];
      for (const [orderId,fact] of paid) {
        const snapshot = snapshots.get(orderId);
        const purchase = state.purchases?.[orderId];
        if (!snapshot && !purchase) return unavailable();
        const origin = orderAdOrigin(state,fact,snapshot);
        if (origin.adVerification) {
          if (adVerification!=="unavailable") adVerification=origin.adVerification;
          continue;
        }
        const credit = snapshot?.frozenAt ? snapshot.creditedCampaignId : purchase?.campaignId;
        if (credit!==campaignId) continue;
        if (origin.status!=="identified" || purchase && purchase.fact.currency!==fact.currency) return unavailable();
        const {paidAt,currency,paidCents} = fact;
        const refundedCents = Math.min(paidCents,fact.refundedCents);
        const order = {orderId,paidAt,currency,paidCents,refundedCents,netRevenueCents:paidCents-refundedCents,origin};
        if (query.currency && query.currency!==currency) continue;
        if (query.adId && (creditLine(order)?.adId ?? "unidentified")!==query.adId) continue;
        orders.push(order);
      }
      orders.sort((a,b)=>Date.parse(b.paidAt)-Date.parse(a.paidAt) || a.orderId.localeCompare(b.orderId));
      const pages=Math.max(1,Math.ceil(orders.length/10)),page=Math.min(query.page,pages);
      return {...base,timezone,status:"available",adVerification,
        ...campaignRevenue(orders,query.currency ?? campaign?.draft.budget?.currency ?? "BRL"),
        orders:orders.slice((page-1)*10,page*10),page,pages};
    } catch { return unavailable(); }
  }
}
