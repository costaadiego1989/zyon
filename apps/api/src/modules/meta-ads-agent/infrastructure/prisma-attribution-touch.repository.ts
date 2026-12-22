import { rejectJourneyOrigin } from "../../checkout/application/services/journey-event-writer.js";
import { persistJourneyEvent } from "../../../shared/persistence/journey-event.js";
import { sessionKey } from "../../checkout/domain/services/journey-link.js";
import type { JourneyOrigin } from "../../checkout/application/services/journey-origin.js";
import type { MetaAdsRecord, MetaAdsStoreState } from "../domain/types.js";
import type {Prisma, PrismaClient} from '@prisma/client';
import {MetaAdsError,type AttributionReceipt,type AttributionTouch,type AttributionTouchRepository,type Clock} from '../domain/types.js';
import {requireIdentifier,stableDigest} from '../domain/offer.js';
import {PrismaMetaAdsRepository} from './prisma-meta-ads.repository.js';

async function journalStoreTouch(tx: Prisma.TransactionClient,state: MetaAdsStoreState,record: MetaAdsRecord) {
  if (record.kind !== "attribution_touch") return;
  const touch = record.payload as AttributionTouch;
  if (touch.source !== "store" || !touch.consent) return;
  const campaign = state.campaigns[touch.campaignId];
  const ref = touch.adReference;
  if (!campaign?.remoteAccountId || !campaign.remoteCampaignId || !campaign.createdByAgent) return;
  if (ref && (state.connection.account?.id !== ref.accountId || !["connected","limited"].includes(state.connection.status)
    || ref.accountId !== campaign.remoteAccountId || ref.remoteCampaignId !== campaign.remoteCampaignId
    || ref.adSetId !== campaign.remoteAdSetId || !campaign.remoteAdIds.includes(ref.adId))) {
    throw new MetaAdsError("attribution_origin_invalid",403);
  }
  const origin: JourneyOrigin = {channel:"storefront",touchId:touch.id,observedAt:touch.observedAt,
    entryReference:!!touch.entryReference,precision:ref ? "ad" : "campaign",accountId:campaign.remoteAccountId,
    campaignId:campaign.id,remoteCampaignId:campaign.remoteCampaignId,campaignName:campaign.draft.name,
    adSetId:ref?.adSetId ?? null,adSetName:ref ? campaign.draft.name : null,
    adId:ref?.adId ?? null,adName:ref ? campaign.draft.name : null};
  const session = {merchantId:touch.merchantId,sessionKind:"cart",sessionId:touch.sessionId,revision:0} as const;
  await persistJourneyEvent(tx,"store-ad:"+touch.id,[sessionKey(session)],{
    ...session,channel:"storefront",stage:"store_referral",occurredAt:new Date(touch.observedAt),
    adOrigin:origin,adStatus:"verified",
  });
}

export class PrismaAttributionTouchRepository implements AttributionTouchRepository {
 private readonly repo:PrismaMetaAdsRepository;
 constructor(private readonly db:PrismaClient,private readonly clock:Clock=()=>new Date(),private readonly journal=false){this.repo=new PrismaMetaAdsRepository(db,journal ? journalStoreTouch : undefined);}
 async rejectStoreOrigin(merchantId: string, reason: "invalid_origin" | "missing_consent") {
  if (this.journal) await rejectJourneyOrigin(this.db, merchantId, "storefront", reason);
 }
 async capture(merchantId:string,receipt:AttributionReceipt,idempotencyKey:string):Promise<AttributionTouch>{
  requireIdentifier(merchantId);requireIdentifier(receipt.campaignId);requireIdentifier(receipt.sessionId);requireIdentifier(idempotencyKey);
  const key=`attribution-touch:${receipt.sessionId}:${idempotencyKey}`,digest=stableDigest({campaignId:receipt.campaignId,sessionId:receipt.sessionId,source:receipt.source,ad:receipt.adReference??null});
  const marker=`attribution-touch-session:${receipt.sessionId}`;
  const revoked=`attribution-revoked:${receipt.sessionId}`;
  return this.repo.mutate(merchantId,[key,marker,revoked],(state,records)=>{
   if (receipt.adReference && (!receipt.consent || records.has(revoked))) throw new MetaAdsError("attribution_consent_invalid", 403);
   const existing=records.get(key)?.payload as AttributionTouch|undefined;
   if(existing){if(stableDigest({campaignId:existing.campaignId,sessionId:existing.sessionId,source:existing.source,ad:existing.adReference??null})!==digest)throw new MetaAdsError('attribution_touch_conflict',409);return{result:existing};}
   const sequence=(state.attributionObservationSequence??0)+1;if(!Number.isSafeInteger(sequence))throw new MetaAdsError('attribution_sequence_unavailable',503);
   const now=this.clock().toISOString();
   const touch:AttributionTouch={...receipt,sessionId:receipt.sessionId!,id:`touch_${stableDigest({merchantId,key})}`,merchantId,observedAt:now,observationSequence:sequence,idempotencyKey};
   if(records.has(revoked)){touch.consent=false;touch.fbc=null;touch.fbp=null;touch.ctwaClid=null;touch.clientUserAgent=null;}
   state.attributionObservationSequence=sequence;return{result:touch,records:[{key,kind:'attribution_touch',payload:touch,createdAt:now},...(records.has(marker)?[]:[{key:marker,kind:'attribution' as const,payload:{sessionId:receipt.sessionId},createdAt:now}])]};
  });
 }
 async byId(merchantId:string,id:string):Promise<AttributionTouch|null>{requireIdentifier(merchantId);requireIdentifier(id);const [row]=await this.db.$queryRaw<Array<{payload:AttributionTouch}>>`SELECT payload FROM meta_ads_agent_records WHERE merchant_id=${merchantId} AND kind='attribution_touch' AND payload->>'id'=${id} LIMIT 1`;return row?.payload??null;}
 async eligible(merchantId:string,sessionIds:string[],since:string,until:string):Promise<AttributionTouch[]>{
  requireIdentifier(merchantId);if(!Array.isArray(sessionIds)||sessionIds.length>10)throw new MetaAdsError('attribution_sessions_invalid');sessionIds.forEach(requireIdentifier);
  const start=new Date(since),end=new Date(until);if(!Number.isFinite(start.getTime())||!Number.isFinite(end.getTime())||end<start||end.getTime()-start.getTime()>168*3600000)throw new MetaAdsError('attribution_period_invalid');
  if(!sessionIds.length)return[];
  const rows=await this.db.$queryRaw<Array<{payload:AttributionTouch}>>`SELECT payload FROM meta_ads_agent_records WHERE merchant_id=${merchantId} AND kind='attribution_touch' AND payload->>'sessionId'=ANY(${sessionIds}::text[]) AND created_at >= (${start}::timestamptz AT TIME ZONE 'UTC')
    AND created_at <= (${end}::timestamptz AT TIME ZONE 'UTC') ORDER BY created_at DESC,(payload->>'observationSequence')::bigint DESC LIMIT 500`;
  return rows.map(row=>row.payload);
 }
}
