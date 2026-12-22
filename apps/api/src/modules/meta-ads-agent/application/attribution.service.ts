import { createHash, createHmac, timingSafeEqual, randomUUID } from "node:crypto";
import { MetaAdsError, type JourneyPurchasePort, type JourneyPurchaseDecision, type MetaAdsStoreState, type MetaAdsRepository, type CommerceContextPort, type AttributionReceipt, type AttributionTouchRepository, type AttributionTouch, type PurchaseAttributionBinding, type AttributedPurchase, type PurchaseSignal, type ConversionsPort, type MetaAccess, type Clock, type IdFactory } from "../domain/types.js";
import { requireIdentifier,stableDigest } from "../domain/offer.js";
import {resolveLastClick} from '../domain/last-click-attribution.js';
import type { ConnectionService } from "./connection.service.js";

interface ConsentInput { sessionId: string; consent: boolean; consentVersion: string; idempotencyKey?:string; }
interface StoreOrigin extends ConsentInput { entryReference?: boolean; token: string; fbc?: string | null; fbp?: string | null; clientUserAgent?: string | null; }
interface WhatsappOrigin extends ConsentInput { adId: string; ctwaClid?: string; }
const eventId = (merchantId: string, orderId: string) => `zyon_purchase_${createHash("sha256").update(JSON.stringify([merchantId, orderId])).digest("hex")}`;
const cookie = (value: unknown) => typeof value === "string" && /^fb\.\d\.\d{10,16}\.[A-Za-z0-9._-]{1,500}$/.test(value) ? value : null;

export class AttributionService {
  constructor(private readonly repo: MetaAdsRepository, private readonly commerce: Pick<CommerceContextPort, "paidOrder" | "getProfile">,
    private readonly connection: Pick<ConnectionService, "access">, private readonly conversions: ConversionsPort, private readonly signingKey: string | undefined,
    private readonly clock: Clock = () => new Date(), private readonly id: IdFactory = randomUUID,private readonly touches?:AttributionTouchRepository,
    private readonly journeys?: JourneyPurchasePort) {}
  private signature(merchantId: string, campaignId: string): string {
    const key = Buffer.from(this.signingKey ?? "", "base64");
    if (key.length !== 32 || key.toString("base64") !== this.signingKey) throw new MetaAdsError("attribution_not_configured", 503);
    return createHmac("sha256", key).update(JSON.stringify(["zyon-meta-ad-v1", merchantId, campaignId])).digest("base64url");
  }
  trackingToken(merchantId: string, campaignId: string): string { requireIdentifier(merchantId); requireIdentifier(campaignId); return `${campaignId}.${this.signature(merchantId, campaignId)}`; }
  trackedUrl(merchantId: string, campaignId: string, original: string): string {
    const url = new URL(original); if (url.protocol !== "https:") throw new MetaAdsError("attribution_url_invalid");
    url.searchParams.set("zyon_ad", this.trackingToken(merchantId, campaignId)); return url.toString();
  }
  async adDestination(merchantId: string, campaignId: string, original: string) {
    const campaign = await this.campaign(merchantId, campaignId);
    const url = new URL(original);
    if (url.protocol !== "https:" || url.username || url.password || url.searchParams.has("zyon_ad")
      || campaign.draft.destination !== "store" || !campaign.products.some(product => product.storefrontUrl === original)) {
      throw new MetaAdsError("attribution_url_invalid", 403);
    }
    const token = `v2.${randomUUID()}`;
    const key = `ad-destination:${stableDigest(token)}`;
    url.searchParams.set("zyon_ad", token);
    // The creative precedes the ad. Only the provider's confirmed ID activates this link.
    const bind = async (adId: string) => {
      await this.repo.mutate(merchantId, [key], (state, records) => {
        const live = state.campaigns[campaignId];
        if (!live?.createdByAgent || !live.remoteAccountId || live.remoteAccountId !== state.connection.account?.id
          || !live.remoteCampaignId || live.remoteCampaignId !== campaign.remoteCampaignId || !live.remoteAdSetId
          || live.remoteAdSetId !== campaign.remoteAdSetId || !live.remoteAdIds.includes(adId) || records.has(key)) {
          throw new MetaAdsError("attribution_origin_invalid", 403);
        }
        const adReference = { accountId: live.remoteAccountId, remoteCampaignId: live.remoteCampaignId, adSetId: live.remoteAdSetId, adId };
        return {result: null, records: [{key, kind: "attribution", createdAt: this.clock().toISOString(),
          payload: {campaignId, adReference, destination: stableDigest(original)}}]};
      });
    };
    return { url: url.href, bind };
  }

  private async storeOrigin(merchantId: string, token: string) {
    if (/^v2[.][a-z0-9-]{36}$/.test(token)) {
      const record = await this.repo.getRecord<{campaignId: string; adReference: NonNullable<AttributionReceipt["adReference"]>; destination: string}>(
        merchantId, `ad-destination:${stableDigest(token)}`);
      if (!record) throw new MetaAdsError("attribution_origin_invalid", 403);
      const {campaignId, adReference, destination} = record.payload;
      const campaign = await this.campaign(merchantId, campaignId);
      const {connection} = await this.repo.read(merchantId);
      if (!["connected", "limited"].includes(connection.status) || connection.account?.id !== adReference.accountId
        || campaign.remoteAccountId !== adReference.accountId || campaign.remoteCampaignId !== adReference.remoteCampaignId
        || campaign.remoteAdSetId !== adReference.adSetId || !campaign.remoteAdIds.includes(adReference.adId)
        || !campaign.products.some(product => stableDigest(product.storefrontUrl) === destination)) {
        throw new MetaAdsError("attribution_origin_invalid", 403);
      }
      return {campaignId, adReference};
    }
    const [campaignId, signature] = token.split(".");
    requireIdentifier(campaignId);
    const expected = this.signature(merchantId, campaignId);
    if (token.split(".").length !== 2 || !signature || Buffer.byteLength(signature) !== expected.length
      || !timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) throw new MetaAdsError("attribution_origin_invalid", 403);
    await this.campaign(merchantId, campaignId);
    return { campaignId, adReference: undefined };
  }

  private async campaign(merchantId: string, campaignId: string) {
    const state = await this.repo.read(merchantId); const campaign = Object.hasOwn(state.campaigns, campaignId) ? state.campaigns[campaignId] : null;
    const origin = (await this.repo.getRecord<{ source: string; campaignId: string }>(merchantId, `campaign-origin:${campaignId}`))?.payload;
    if (!campaign?.createdByAgent || !campaign.remoteCampaignId || origin?.source !== "agent" || origin.campaignId !== campaignId) throw new MetaAdsError("attribution_origin_invalid", 403);
    return campaign;
  }
  async captureStore(merchantId: string, input: StoreOrigin): Promise<AttributionReceipt> {
    requireIdentifier(merchantId);
    requireIdentifier(input.sessionId);
    try {
      return await this.captureStoreOrigin(merchantId, input);
    } catch (error) {
      if (error instanceof MetaAdsError && ["attribution_origin_invalid", "attribution_consent_invalid", "invalid_identifier"].includes(error.code)) {
        const reason = error.code === "attribution_consent_invalid" ? "missing_consent" : "invalid_origin";
        // A counter failure must preserve the original validation response.
        await this.touches?.rejectStoreOrigin?.(merchantId, reason).catch(() => undefined);
      }
      throw error;
    }
  }
  private async captureStoreOrigin(merchantId: string, input: StoreOrigin): Promise<AttributionReceipt> {
    if (typeof input.token !== "string" || input.token.length > 300) throw new MetaAdsError("attribution_origin_invalid", 403);
    const { campaignId, adReference } = await this.storeOrigin(merchantId, input.token);
    const clientUserAgent = typeof input.clientUserAgent === "string" && input.clientUserAgent.length <= 1024 && !/[\r\n\x00]/.test(input.clientUserAgent) ? input.clientUserAgent : null;
    return this.capture(merchantId, campaignId, "store", input, { fbc: cookie(input.fbc), fbp: cookie(input.fbp), ctwaClid: null, clientUserAgent }, adReference, input.entryReference);
  }
  /** Called only by the authenticated provider ingress bridge, never by a public request body. */
  async captureWhatsapp(merchantId: string, input: WhatsappOrigin): Promise<AttributionReceipt> {
    if (typeof input.adId !== "string" || !/^\d+$/.test(input.adId) || (input.ctwaClid !== undefined && (typeof input.ctwaClid !== "string" || !/^[A-Za-z0-9_-]{1,512}$/.test(input.ctwaClid))) || (input.consent && !input.ctwaClid)) throw new MetaAdsError("attribution_origin_invalid", 403);
    const state = await this.repo.read(merchantId); const campaign = Object.values(state.campaigns).find(value => value.remoteAdIds.includes(input.adId) && value.createdByAgent);
    if (!campaign) throw new MetaAdsError("attribution_origin_invalid", 403);
    await this.campaign(merchantId, campaign.id);
    return this.capture(merchantId, campaign.id, "whatsapp", input, { fbc: null, fbp: null, ctwaClid: input.ctwaClid ?? null });
  }
  private async capture(merchantId: string, campaignId: string, source: AttributionReceipt["source"], input: ConsentInput, identifiers: Pick<AttributionReceipt, "fbc" | "fbp" | "ctwaClid" | "clientUserAgent">, adReference?: AttributionReceipt["adReference"], entryReference?: boolean): Promise<AttributionReceipt> {
    requireIdentifier(input.sessionId);
    if(input.idempotencyKey!==undefined)requireIdentifier(input.idempotencyKey);
    if (typeof input.consent !== "boolean" || typeof input.consentVersion !== "string" || !/^[A-Za-z0-9._-]{1,80}$/.test(input.consentVersion)) throw new MetaAdsError("attribution_consent_invalid");
    const consent=input.consent&&!await this.repo.getRecord(merchantId,`attribution-revoked:${input.sessionId}`);
    if (adReference && !consent) throw new MetaAdsError("attribution_consent_invalid", 403);
    const now = this.clock().toISOString(); const receipt: AttributionReceipt = { ...(source === "store" ? {entryReference: !!entryReference} : {}), ...(adReference ? {adReference} : {}), id: requireIdentifier(this.id()), campaignId, sessionId: input.sessionId, consent, consentVersion: input.consentVersion, grantedAt: now, revokedAt: null, source,
      fbc: consent ? identifiers.fbc : null, fbp: consent ? identifiers.fbp : null, ctwaClid: consent ? identifiers.ctwaClid : null, clientUserAgent: consent ? identifiers.clientUserAgent ?? null : null };
    const key = `attribution-session:${input.sessionId}`;
    const first=await this.repo.mutate(merchantId, [key,`attribution-revoked:${input.sessionId}`], (_state, records) => {
      if (adReference && records.has(`attribution-revoked:${input.sessionId}`)) throw new MetaAdsError("attribution_consent_invalid", 403);
      if(records.has(`attribution-revoked:${input.sessionId}`)){receipt.consent=false;receipt.fbc=null;receipt.fbp=null;receipt.ctwaClid=null;receipt.clientUserAgent=null;}
      const existing = records.get(key)?.payload as AttributionReceipt | undefined;
      return existing ? { result: existing } : { result: receipt, records: [{ key, kind: "attribution", payload: receipt, createdAt: now }] };
    });
    return this.touches?this.touches.capture(merchantId,receipt,input.idempotencyKey??stableDigest({sessionId:input.sessionId,campaignId,source,...(adReference ? {adReference} : {})})):first;
  }
  async revoke(merchantId: string, sessionId: string): Promise<void> {
    requireIdentifier(sessionId); const key = `attribution-revoked:${sessionId}`;
    await this.repo.mutate(merchantId, [key], (_state, records) => ({ result: undefined, records: records.has(key) ? [] : [{ key, kind: "attribution", payload: { sessionId, revokedAt: this.clock().toISOString() }, createdAt: this.clock().toISOString() }] }));
  }
  /** Caller supplies the binding only after reading the canonical checkout session on the server. */
  async bindSession(merchantId: string, originSessionId: string, checkoutSessionId: string): Promise<AttributionReceipt | null> {
    requireIdentifier(originSessionId); requireIdentifier(checkoutSessionId);
    const sourceKey = `attribution-session:${originSessionId}`; const targetKey = `attribution-session:${checkoutSessionId}`;
    const bindingKey=`attribution-binding:${checkoutSessionId}`;
    return this.repo.mutate<AttributionReceipt | null>(merchantId, [sourceKey, targetKey,...(this.touches?[bindingKey]:[])], (_state, records) => {
      const source = records.get(sourceKey)?.payload as AttributionReceipt | undefined;
      if (!source) return { result: null };
      const existing = records.get(targetKey)?.payload as AttributionReceipt | undefined;
      if (existing) {
        if(this.touches){const binding=records.get(bindingKey)?.payload as {originSessionId?:string}|undefined;if(binding?binding.originSessionId!==originSessionId:existing.originSessionId&&existing.originSessionId!==originSessionId)throw new MetaAdsError('attribution_binding_conflict',409);return{result:existing,records:binding?[]:[{key:bindingKey,kind:'attribution',payload:{originSessionId},createdAt:this.clock().toISOString()}]};}
        if (existing.campaignId !== source.campaignId || (existing.originSessionId ?? existing.sessionId) !== (source.originSessionId ?? source.sessionId)) throw new MetaAdsError("attribution_binding_conflict", 409);
        return { result: existing };
      }
      const bound: AttributionReceipt = { ...source, id: requireIdentifier(this.id()), sessionId: checkoutSessionId, originSessionId: source.originSessionId ?? originSessionId };
      return { result: bound, records: [{ key: targetKey, kind: "attribution", payload: bound, createdAt: this.clock().toISOString() },...(this.touches?[{key:bindingKey,kind:'attribution' as const,payload:{originSessionId},createdAt:this.clock().toISOString()}]:[])] };
    });
  }
  private async consent(merchantId: string, sessionId: string, origin?:AttributionReceipt|null): Promise<AttributionReceipt | null> {
    const receipt = origin===undefined?(await this.repo.getRecord<AttributionReceipt>(merchantId, `attribution-session:${sessionId}`))?.payload:origin;
    return receipt?.consent && !receipt.revokedAt && !await this.repo.getRecord(merchantId, `attribution-revoked:${sessionId}`) && (!receipt.originSessionId || !await this.repo.getRecord(merchantId, `attribution-revoked:${receipt.originSessionId}`)) && (!receipt.sessionId||!await this.repo.getRecord(merchantId,`attribution-revoked:${receipt.sessionId}`)) ? receipt : null;
  }
  private async frozenOrigin(merchantId:string,purchase:AttributedPurchase,legacy:AttributionReceipt|null):Promise<AttributionReceipt|null>{
    if(purchase.attribution?.rule==='last_click_7d_v2'){
      const touch=purchase.attribution.touchId?await this.touches!.byId(merchantId,purchase.attribution.touchId):null;
      return touch&&touch.campaignId===purchase.campaignId&&Date.parse(touch.observedAt)<=Date.parse(purchase.fact.paidAt)?touch:null;
    }
    return legacy&&legacy.campaignId===purchase.campaignId?legacy:null;
  }
  async reconcilePurchase(merchantId: string, orderId: string, attempt = 0,
    mode: "purchase" | "internal_only" = "purchase"): Promise<AttributedPurchase | null> {
    requireIdentifier(orderId); const fact = await this.commerce.paidOrder(merchantId, orderId);
    if (!fact?.paid || fact.merchantId !== merchantId || fact.orderId !== orderId || !Number.isSafeInteger(fact.paidCents) || fact.paidCents <= 0 || !Number.isSafeInteger(fact.refundedCents) || fact.refundedCents < 0 || fact.refundedCents > fact.paidCents || !/^[A-Z]{3}$/.test(fact.currency) || !Number.isFinite(new Date(fact.paidAt).getTime())) return null;
    const origin = (await this.repo.getRecord<AttributionReceipt>(merchantId, `attribution-session:${fact.sessionId}`))?.payload;
    const verified = origin && new Date(origin.grantedAt) <= new Date(fact.paidAt) ? origin : null;
    const identity = eventId(merchantId, orderId); const now = this.clock().toISOString();
    const initial=await this.repo.read(merchantId);let latest:AttributionTouch|null=null;let versionedSession=false;
    if(this.touches&&!initial.purchases?.[orderId]){
      const binding=(await this.repo.getRecord<{originSessionId:string}>(merchantId,`attribution-binding:${fact.sessionId}`))?.payload;
      const sessionIds=[...new Set([fact.sessionId,...(binding?.originSessionId?[binding.originSessionId]:origin?.originSessionId?[origin.originSessionId]:[])])];
      latest=resolveLastClick({merchantId,sessionIds,paidAt:fact.paidAt,touches:await this.touches.eligible(merchantId,sessionIds,new Date(Date.parse(fact.paidAt)-168*3600000).toISOString(),fact.paidAt)});
      versionedSession=(await Promise.all(sessionIds.map(id=>this.repo.getRecord(merchantId,`attribution-touch-session:${id}`)))).some(Boolean);
    }
    const update = (state: MetaAdsStoreState, decision?: JourneyPurchaseDecision) => {
      state.purchases ??= {};
      const previous = state.purchases[orderId];
      const fixed = previous && !previous.adVerification ? previous : undefined;
      if (this.touches && !fixed && (state.attributionObservationSequence ?? 0) !== (initial.attributionObservationSequence ?? 0)) {
        throw new MetaAdsError("attribution_origin_changed",409);
      }
      const selected = decision ?? (this.touches ? latest ?? (!versionedSession ? verified : null) : verified);
      const attribution: PurchaseAttributionBinding | undefined = decision?.pending ? undefined
        : fixed?.attribution ?? (!this.touches ? undefined
          : fixed ? {rule:"legacy",touchId:null,observedAt:null,frozenAt:fixed.reconciledAt}
          : {rule:decision || latest || versionedSession || !verified ? "last_click_7d_v2" : "legacy",
            touchId:decision ? decision.touchId : latest?.id ?? null,
            observedAt:decision ? decision.observedAt : latest?.observedAt ?? (!versionedSession ? verified?.grantedAt : null) ?? null,
            frozenAt:now});
      const purchase: AttributedPurchase = {
        orderId,eventId:identity,campaignId:fixed ? fixed.campaignId : selected?.campaignId ?? null,
        source:fixed ? fixed.source : selected?.source ?? null, fact:previous ? {...fact,paidAt:previous.fact.paidAt} : fact,
        netRevenueCents:fact.paidCents-fact.refundedCents, signalStatus:previous?.signalStatus ?? "not_authorized", reconciledAt:now,
        ...(attribution ? {attribution} : {}), ...(decision?.pending ? {adVerification:decision.pending} : {}),
      };
      state.purchases[orderId] = purchase;
      return {result:null};
    };
    try {
      if (this.journeys && (!initial.purchases?.[orderId] || initial.purchases[orderId].adVerification)) {
        await this.journeys.mutate(fact,now,update);
      } else await this.repo.mutate(merchantId,[],state => update(state));
    } catch (error) {
      if (error instanceof MetaAdsError && error.code === "attribution_origin_changed" && attempt < 3) {
        return this.reconcilePurchase(merchantId,orderId,attempt+1,mode);
      }
      throw error;
    }
    const purchase=(await this.repo.read(merchantId)).purchases![orderId];
    if (purchase.adVerification || mode === "internal_only") return purchase;
    const frozen=this.touches?await this.frozenOrigin(merchantId,purchase,verified):verified;
    const consent = frozen&&purchase.campaignId===frozen.campaignId?await this.consent(merchantId, fact.sessionId,frozen):null;
    if (consent && fact.refundedCents === 0) {
      let access: MetaAccess | null = null;
      try { access = await this.connection.access(merchantId, { destination: consent.source }); } catch { /* Purchase remains valid without advertising access. */ }
      const state = await this.repo.read(merchantId); const campaign = state.campaigns[consent.campaignId];
      if (access && campaign?.remoteAccountId === access.accountId) {
        const key = `purchase-signal:${identity}`;
        const claimed = await this.repo.mutate(merchantId, [key, `attribution-revoked:${fact.sessionId}`], (current, records) => {
          if (records.has(key) || records.has(`attribution-revoked:${fact.sessionId}`)) return { result: false };
          current.purchases![orderId].signalStatus = "sending";
          return { result: true, records: [{ key, kind: "purchase", payload: { eventId: identity, status: "sending", campaignId: consent.campaignId }, createdAt: now }] };
        });
        if (claimed) {
          let status: "sent" | "failed" | "unknown";
          try {
            const epoch = access.connectionEpoch;
            access.assertWriteAuthorized = async () => {
              const currentAccess = await this.connection.access(merchantId, { destination: consent.source });
              if (currentAccess.connectionEpoch !== epoch || !await this.consent(merchantId, fact.sessionId,consent)) throw new MetaAdsError("meta_conversion_authorization_changed", 409);
            };
            const profile = consent.source === "store" ? await this.commerce.getProfile(merchantId) : null;
            const response = await this.conversions.send(access, { eventId: identity, eventTime: fact.paidAt, orderId, currency: fact.currency, valueCents: fact.paidCents, source: consent.source, fbc: consent.fbc, fbp: consent.fbp, ctwaClid: consent.ctwaClid ?? null, clientUserAgent: consent.clientUserAgent ?? null, eventSourceUrl: profile?.storefrontUrl ?? null }); status = response.status;
          }
          catch { status = "unknown"; }
          await this.repo.mutate(merchantId, [], current => { current.purchases![orderId].signalStatus = status; return { result: null, records: [{ key: `purchase-signal-result:${identity}`, kind: "purchase", payload: { eventId: identity, status }, createdAt: this.clock().toISOString() }] }; });
        }
      }
    }
    return (await this.repo.read(merchantId)).purchases![orderId];
  }
  async browserPurchase(merchantId: string, sessionId: string, orderId: string): Promise<PurchaseSignal | null> {
    const fact = await this.commerce.paidOrder(merchantId, orderId);
    if (!fact?.paid || fact.merchantId !== merchantId) return null;
    if (fact.sessionId !== sessionId) throw new MetaAdsError("attribution_session_forbidden", 403);
    if (this.clock().getTime() - Date.parse(fact.paidAt) > 48 * 3600000) return null;
    const purchase=this.touches?await this.reconcilePurchase(merchantId,fact.orderId):null;
    if (purchase?.adVerification) return null;
    const legacy=(await this.repo.getRecord<AttributionReceipt>(merchantId,`attribution-session:${sessionId}`))?.payload??null;
    const frozen=this.touches&&purchase?await this.frozenOrigin(merchantId,purchase,legacy):undefined;
    const consent = await this.consent(merchantId, sessionId,frozen);
    if (!consent || fact.refundedCents !== 0 || new Date(consent.grantedAt) > new Date(fact.paidAt)) return null;
    return { eventId: eventId(merchantId, fact.orderId), eventTime: fact.paidAt, orderId: fact.orderId, valueCents: fact.paidCents, currency: fact.currency, source: consent.source, fbc: consent.fbc, fbp: consent.fbp, ctwaClid: consent.ctwaClid ?? null };
  }
  async report(merchantId: string, since: string, until: string, timezone = "UTC"): Promise<AttributedPurchase[]> {
    const start = Date.parse(since); const end = Date.parse(until) + (/^\d{4}-\d{2}-\d{2}$/.test(until) ? 86400000 : 0);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || end - start > 367 * 86400000) throw new MetaAdsError("attribution_period_invalid");
    const rows = Object.values((await this.repo.read(merchantId)).purchases ?? {});
    if (/^\d{4}-\d{2}-\d{2}$/.test(since) && /^\d{4}-\d{2}-\d{2}$/.test(until)) {
      let formatter: Intl.DateTimeFormat; try { formatter = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }); } catch { throw new MetaAdsError("attribution_timezone_unavailable", 409); }
      return rows.filter(value => {
        const parts = Object.fromEntries(formatter.formatToParts(new Date(value.fact.paidAt)).map(part => [part.type, part.value])); const day = `${parts.year}-${parts.month}-${parts.day}`;
        return day >= since && day <= until;
      });
    }
    return rows.filter(value => Date.parse(value.fact.paidAt) >= start && Date.parse(value.fact.paidAt) < end);
  }
}
