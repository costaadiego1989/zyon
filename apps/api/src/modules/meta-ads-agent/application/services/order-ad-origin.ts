import type { SalesJourneyPurchase } from "@prisma/client";
import type { MetaAdsOrderAdOrigin, MetaAdsOriginLine, MetaAdsPurchaseSignalStatus } from "@zyon/shared-types";
import type { JourneyOrigin } from "../../../checkout/application/services/journey-origin.js";
import type { AttributedPurchase, MetaAdsStoreState, PaidOrderFact } from "../../domain/types.js";

function signal(purchase?: AttributedPurchase): MetaAdsPurchaseSignalStatus {
  return purchase?.signalStatus === "sent" ? "accepted" : purchase?.signalStatus === "sending" ? "pending"
    : purchase?.signalStatus ?? "not_authorized";
}

export function unavailableOrigin(orderId:string): MetaAdsOrderAdOrigin {
  return {orderId,status:"unavailable",rule:"legacy",campaignId:null,campaignName:null,source:null,observedAt:null,
    paidAt:null,frozenAt:null,signalStatus:"unknown",origins:[]};
}

// Expose only display fields. Identifiers for the account, touch and session stay on the server.
function line(origin:JourneyOrigin, role:"entry"|"credit"): MetaAdsOriginLine {
  const {precision,campaignId,campaignName,adSetId,adSetName,adId,adName,channel,observedAt} = origin;
  return {precision,campaignId,campaignName,adSetId,adSetName,adId,adName,roles:[{role,channel,observedAt}]};
}

export function orderAdOrigin(state:MetaAdsStoreState, fact:PaidOrderFact, frozen?:SalesJourneyPurchase|null): MetaAdsOrderAdOrigin {
  const orderId = fact.orderId;
  const missing = unavailableOrigin(orderId);
  if (!fact.paid) return {...missing,status:"unpaid",signalStatus:"not_authorized"};
  const purchase = state.purchases?.[orderId];
  if (state.merchantId !== fact.merchantId || purchase && (purchase.orderId !== orderId || purchase.fact.merchantId !== fact.merchantId)) {
    return missing;
  }
  const base = {...missing,paidAt:fact.paidAt,signalStatus:signal(purchase)};
  if (frozen?.frozenAt) {
    const entry = frozen.entryOrigin as JourneyOrigin|null;
    const credit = frozen.creditedOrigin as JourneyOrigin|null;
    if (frozen.merchantId !== fact.merchantId || frozen.orderId !== orderId || frozen.attributionRule !== "last_click_7d_v2"
      || (credit?.campaignId ?? null) !== frozen.creditedCampaignId || (credit?.adId ?? null) !== frozen.creditedAdId
      || [entry,credit].some(o => o && (!o.accountId || o.accountId !== state.connection.account?.id))) return missing;
    const origins = entry ? [line(entry,"entry")] : [];
    if (credit) {
      const sale = line(credit,"credit");
      if (entry?.adId && entry.adId === credit.adId && entry.campaignId === credit.campaignId) {
        origins[0].roles.push(...sale.roles);
      } else origins.push(sale);
    }
    return {...base,origins,status:credit ? "identified":"unidentified",rule:frozen.attributionRule,
      campaignId:credit?.campaignId ?? null,campaignName:credit?.campaignName ?? null,
      source:credit ? credit.channel === "storefront" ? "store":"whatsapp" : null,
      observedAt:credit?.observedAt ?? null,frozenAt:frozen.frozenAt.toISOString()};
  }
  const adVerification = purchase?.adVerification ?? (frozen && !purchase ? "pending" : undefined);
  if (adVerification) return {...base,status:adVerification === "pending" ? "processing":"unavailable",adVerification};
  if (!purchase) return missing;

  // Historical receipts prove campaign credit only. Do not infer an entry or a specific ad.
  const campaign = purchase.campaignId && Object.hasOwn(state.campaigns,purchase.campaignId)
    ? state.campaigns[purchase.campaignId] : null;
  if (purchase.campaignId && (!campaign || campaign.remoteAccountId && state.connection.account
    && campaign.remoteAccountId !== state.connection.account.id)) return missing;
  const source = campaign ? purchase.source : null;
  const observedAt = purchase.attribution?.observedAt ?? null;
  const origins:MetaAdsOriginLine[] = campaign ? [{precision:"campaign",campaignId:campaign.id,campaignName:campaign.draft.name,
    adSetId:null,adSetName:null,adId:null,adName:null,roles:[{role:"credit",channel:source === "store" ? "storefront":source,observedAt}]}] : [];
  return {...base,origins,status:campaign ? "identified":"unidentified",rule:purchase.attribution?.rule ?? "legacy",
    campaignId:campaign?.id ?? null,campaignName:campaign?.draft.name ?? null,source,observedAt,
    frozenAt:purchase.attribution?.frozenAt ?? purchase.reconciledAt};
}
