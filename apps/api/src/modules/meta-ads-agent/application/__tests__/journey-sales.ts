import { readFile } from "node:fs/promises";
import type { MetaAdsCampaign } from "@zyon/shared-types";
import type { JourneyOrigin } from "../../../checkout/application/services/journey-origin.js";
import type { testDatabase } from "../../infrastructure/__tests__/database.js";
import { CommerceContextAdapter } from "../../infrastructure/commerce-context.adapter.js";
import { PrismaMetaAdsRepository } from "../../infrastructure/prisma-meta-ads.repository.js";
import { CampaignSalesQueryService } from "../campaign-sales-query.service.js";

const merchantId = "store-a";
export const paidAt = "2026-12-21T03:00:00.000Z";
export const frozenAt = "2026-12-21T03:01:00.000Z";

export async function journeySales({prisma, sql}: Pick<Awaited<ReturnType<typeof testDatabase>>, "prisma" | "sql">, campaignId = "local") {
  await sql.query(await readFile(new URL("../../../../../prisma/migrations/20261221100000_sales_journeys/migration.sql", import.meta.url), "utf8"));
  await sql.query(`
    CREATE TABLE completed_orders(id TEXT PRIMARY KEY,merchant_id TEXT,session_id TEXT,external_order_id TEXT,order_total NUMERIC,currency TEXT,completed_at TIMESTAMP);
    CREATE TABLE payment_intents(id TEXT PRIMARY KEY,merchant_id TEXT,session_id TEXT,status TEXT,amount_cents INT,approved_amount_cents INT,currency TEXT,amount_breakdown JSONB,status_history JSONB,updated_at TIMESTAMP);
    CREATE TABLE returns(id TEXT PRIMARY KEY,merchant_id TEXT,order_id TEXT);
    CREATE TABLE return_refunds(return_id TEXT,amount_in_cents INT,status TEXT);
  `);
  const repo = new PrismaMetaAdsRepository(prisma);
  const commerce = new CommerceContextAdapter(prisma, {} as never, {} as never, {} as never, {});
  const service = new CampaignSalesQueryService({repo, commerce, journeys:prisma.salesJourneyPurchase, timezone:async () => "America/Sao_Paulo"});
  const entry: JourneyOrigin = {channel:"whatsapp",touchId:"private-1",observedAt:"2026-12-20T12:00:00.000Z",
    entryReference:true,precision:"ad",accountId:"100",campaignId,remoteCampaignId:"200",campaignName:"Summer",
    adSetId:"300",adSetName:"Audience",adId:"500",adName:"First"};
  const credit: JourneyOrigin = {...entry,channel:"storefront",touchId:"private-2",observedAt:"2026-12-21T02:59:00.000Z",
    entryReference:false,adId:"501",adName:"Second"};
  await repo.mutate(merchantId, [], state => {
    state.connection.status = "connected";
    state.connection.account = {id:"100",name:"Store"};
    state.campaigns[campaignId] = {id:campaignId,draft:{name:"Renamed"},remoteAccountId:"100",remoteCampaignId:"200",
      remoteAdSetId:"300",remoteAdIds:["500","501"],createdByAgent:true} as MetaAdsCampaign;
    return {result:null};
  });
  const enteredAt = new Date(entry.observedAt);
  await prisma.salesJourney.create({data:{merchantId,id:"journey",enteredAt,entrySequence:1,lastActivityAt:enteredAt,processedAt:enteredAt}});
  async function add(orderId:string, options:{
    first?:JourneyOrigin|null;last?:JourneyOrigin|null; currency?:string; paid?:boolean; payment?:string;
    legacy?:boolean; verification?:"pending"|"unavailable";
  } = {}) {
    const {first=entry,last=credit,currency="BRL",paid=true,payment=paidAt,legacy,verification} = options;
    const session = "private-session-"+orderId;
    await sql.query("INSERT INTO completed_orders VALUES($1,$2,$3,$4,120,$5,'2026-12-20')",
      [orderId,merchantId,session,"ext-"+orderId,currency]);
    if (!paid) return;
    await sql.query("INSERT INTO payment_intents VALUES($1,$2,$3,'approved',12000,12000,$4,NULL,$5,'2026-12-21')",
      [orderId,merchantId,session,currency,JSON.stringify([{status:"approved",occurredAt:payment}])]);
    const fact = (await commerce.paidOrder(merchantId,orderId))!;
    await repo.mutate(merchantId,[],state => {
      state.purchases ??= {};
      state.purchases[orderId] = {orderId,eventId:"event-"+orderId,fact,netRevenueCents:12000,
        source:last && !verification ? "store" : null,campaignId:verification ? null : last?.campaignId ?? null,
        signalStatus:"not_authorized",reconciledAt:frozenAt,...(verification && {adVerification:verification})};
      return {result:null};
    });
    if (!legacy) await prisma.salesJourneyPurchase.create({data:{merchantId,orderId,journeyId:"journey",paidAt:new Date(payment),
      ...(!verification && {entryOrigin:first ?? undefined,creditedOrigin:last ?? undefined,
        creditedCampaignId:last?.campaignId,creditedAdId:last?.adId,attributionRule:"last_click_7d_v2",frozenAt:new Date(frozenAt)})}});
  }
  const origin = (id:string) => service.orderOrigin(merchantId,id);
  return {service,repo,entry,credit,add,origin,sql,prisma};
}
