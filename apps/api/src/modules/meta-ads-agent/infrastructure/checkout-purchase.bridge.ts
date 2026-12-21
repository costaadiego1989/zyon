import { journeyDigest } from "../../../shared/persistence/journey-event.js";
import type { JourneyAdVerifier } from "../application/services/verify-journey-ad.js";
import type { PrismaClient } from "@prisma/client";
import { appendJourneyEvent } from "../../checkout/application/services/journey-event-writer.js";
import { checkoutBinding } from "../../checkout/domain/services/journey-link.js";
import type { DomainEvent, DomainEventBus } from "../../../shared/events/domain-event-bus.port.js";
import type { MetaAdsRepository, CommerceContextPort, Clock, AttributionSessionBindingPort, PaidOrderFact } from "../domain/types.js";
import type { AttributionService } from "../application/attribution.service.js";
import {stableDigest} from '../domain/offer.js';

export class CheckoutPurchaseBridge {
  private timer: ReturnType<typeof setInterval> | undefined;
  private active: Promise<void> | undefined;
  private stopping = false;
  constructor(private readonly repo: MetaAdsRepository, private readonly commerce: Pick<CommerceContextPort, "paidOrder" | "paidOrders">,
    private readonly attribution: Pick<AttributionService, "reconcilePurchase" | "captureWhatsapp" | "bindSession">, private readonly events: DomainEventBus | undefined,
    private readonly enabled: boolean, private readonly clock: Clock = () => new Date(), private readonly binding?: AttributionSessionBindingPort,
    private readonly db?: PrismaClient, private readonly verifier?: JourneyAdVerifier) {}
  onModuleInit(): void {
    if (this.enabled && !this.events) throw new Error("meta_ads_event_bus_missing");
    if (!this.events) return;
    if (this.verifier) {
      this.events.subscribe("checkout.journey.recorded", event => this.verifier!.verify(event.merchantId), "meta-ads-agent.journey.v1");
    }
    if (this.db) {
      this.events.subscribe("payment.status.changed", event => this.paymentChanged(event), "checkout.journey.payment.v1");
    }
    if (!this.enabled) {
      if (this.verifier) {
        this.timer = setInterval(() => { void this.drain(); }, 60000);
        this.timer.unref();
      }
      if (this.db) this.events.subscribe("order.completed", event => this.completed(event, false), "checkout.journey.purchase.v1");
      return;
    }
    this.events.subscribe("order.completed", event => this.completed(event), "meta-ads-agent.purchase.v1");
    this.events.subscribe("whatsapp.ad_referral", event => this.referral(event), "meta-ads-agent.whatsapp-origin.v1");
    this.timer = setInterval(() => { void this.drain(); }, 60000); this.timer.unref(); void this.drain();
  }
  async onModuleDestroy(): Promise<void> { this.stopping = true; clearInterval(this.timer); await this.active; }
  async completed(event: DomainEvent, advertising = true): Promise<void> {
    const payload = event.payload as { external_order_id?: unknown; order_id?: unknown; session_id?: unknown } | null;
    const orderId = payload?.order_id ?? payload?.external_order_id;
    if (event.eventType !== "order.completed" || typeof orderId !== "string" || !orderId.trim() || orderId.length > 200) return;
    const fact = await this.commerce.paidOrder(event.merchantId, orderId);
    if (!fact?.paid || fact.merchantId !== event.merchantId
      || payload?.session_id !== undefined && payload.session_id !== fact.sessionId
      || payload?.order_id !== undefined && payload.order_id !== fact.orderId) return;
    await this.recordPayment(fact);
    if (!advertising) return;
    const state = await this.repo.read(event.merchantId);
    if (!Object.keys(state.campaigns).length && !this.verifier) return;
    await this.bind(event.merchantId, fact.sessionId);
    await this.attribution.reconcilePurchase(event.merchantId, fact.orderId);
  }

  // Approval can arrive after order completion. The event only triggers a read
  // of local, tenant-scoped financial records and never authorizes a signal.
  private async paymentChanged(event: DomainEvent): Promise<void> {
    const payload = event.payload as { session_id?: unknown; status?: unknown } | null;
    if (!this.db || typeof payload?.session_id !== "string" || !payload.session_id
      || !["approved", "refunded", "chargeback_won"].includes(String(payload.status))) return;
    const orders = await this.db.completedOrder.findMany({
      where: { merchantId: event.merchantId, sessionId: payload.session_id }, select: { id: true }
    });
    for (const order of orders) {
      const fact = await this.commerce.paidOrder(event.merchantId, order.id);
      if (fact?.paid && fact.merchantId === event.merchantId && fact.sessionId === payload.session_id
        && fact.orderId === order.id && (payload.status !== "refunded" || fact.refundedCents > 0)) {
        await this.recordPayment(fact);
        // External campaigns have no periodic managed-campaign scan to pick
        // up a late approval. This financial event cannot authorize delivery.
        if (this.enabled && this.verifier) {
          await this.attribution.reconcilePurchase(fact.merchantId, fact.orderId, 0, "internal_only");
        }
      }
    }
  }

  private async recordPayment(fact: PaidOrderFact): Promise<void> {
    if (!this.db || !fact.paid || !Number.isSafeInteger(fact.paidCents) || fact.paidCents <= 0
      || !Number.isSafeInteger(fact.refundedCents) || fact.refundedCents < 0 || fact.refundedCents > fact.paidCents
      || !/^[A-Z]{3}$/.test(fact.currency) || !Number.isFinite(Date.parse(fact.paidAt))) return;
    const { merchantId, sessionId, orderId } = fact;
    const checkout = { merchantId, sessionId, sessionKind: "checkout" as const, revision: 0 };
    const session = this.binding ? await checkoutBinding(this.binding, checkout) : checkout;
    const evidence = { merchantId, orderId, session, channel: null };
    await this.db.$transaction(async tx => {
      await appendJourneyEvent(tx, { ...evidence, stage: "payment_confirmed",
        sourceKey: "paid:" + orderId, occurredAt: new Date(fact.paidAt) });
      // A refund is observed at reconciliation. Only the financial context
      // owns amounts. Distinct cumulative refunds must survive repeated scans.
      if (fact.refundedCents > 0) await appendJourneyEvent(tx, { ...evidence, stage: "refund_confirmed",
        sourceKey: "refunded:" + orderId + ":" + fact.refundedCents, occurredAt: this.clock() });
    });
  }
  async referral(event: DomainEvent): Promise<void> {
    const payload = event.payload as { adId?: unknown; sessionId?: unknown } | null;
    if (event.eventType !== "whatsapp.ad_referral" || !payload || typeof payload.adId !== "string" || typeof payload.sessionId !== "string") return;
    if (this.db && event.eventId) {
      const eventId = "journey_" + journeyDigest(JSON.stringify([event.merchantId, "wa-ad:" + event.eventId]));
      if (await this.db.salesJourneyEvent.findUnique({where:{merchantId_eventId:{merchantId:event.merchantId,eventId}}})) return;
    }
    const state = await this.repo.read(event.merchantId);
    if (!Object.values(state.campaigns).some(campaign => campaign.createdByAgent && campaign.remoteAdIds.includes(payload.adId as string))) return;
    const idempotencyKey=stableDigest({merchantId:event.merchantId,eventId:event.eventId??null,...(!event.eventId?{sessionId:payload.sessionId,adId:payload.adId}:{})});
    await this.attribution.captureWhatsapp(event.merchantId, { adId: payload.adId, sessionId: payload.sessionId, consent: false, consentVersion: "whatsapp-no-ad-consent-v1",idempotencyKey });
  }
  drain(): Promise<void> { if (this.stopping) return Promise.resolve(); return this.active ??= this.scan().catch(() => undefined).finally(() => { this.active = undefined; }); }
  private async bind(merchantId: string, sessionId: string) { const origin = await this.binding?.parent(merchantId, sessionId); if (origin) await this.attribution.bindSession(merchantId, origin, sessionId); }
  private async scan(): Promise<void> {
    let after: string | undefined;
    while (!this.stopping) {
      const stores = await this.repo.listStoreIds(100, after); if (!stores.length) return;
      for (const merchantId of stores) { try { await this.scanStore(merchantId); } catch { /* Isolate tenant failures; checkpoints only advance on success. */ } }
      if (stores.length < 100) return; after = stores.at(-1);
    }
  }
  private async scanStore(merchantId: string): Promise<void> {
    await this.verifier?.verify(merchantId);
    if (this.verifier && !this.enabled) return;
    const state = await this.repo.read(merchantId); const dates = Object.values(state.campaigns).map(campaign => Date.parse(campaign.createdAt)).filter(Number.isFinite);
    if (!dates.length) {
      // External ad accounts need no managed Zyon campaign. Retry their
      // unresolved purchases even when there is no campaign scan window.
      if (this.verifier) for (const purchase of Object.values(state.purchases ?? {}).filter(p => p.adVerification).slice(0,100)) {
        await this.attribution.reconcilePurchase(merchantId, purchase.orderId, 0, "internal_only");
      }
      return;
    }
    const now = this.clock().getTime(); const since = state.purchaseScan?.since ?? new Date(Math.min(...dates)).toISOString();
    const until = new Date(Math.min(now + 1, Date.parse(since) + 30 * 86400000)).toISOString();
    if (Date.parse(until) > Date.parse(since)) for (const fact of await this.commerce.paidOrders(merchantId, since, until)) if (fact.paid && fact.merchantId === merchantId) {
      await this.recordPayment(fact);
      await this.bind(merchantId, fact.sessionId);
      await this.attribution.reconcilePurchase(merchantId, fact.orderId);
    }
    const existing = Object.keys(state.purchases ?? {}).sort().filter(id => !state.purchaseScan?.refreshAfter || id > state.purchaseScan.refreshAfter).slice(0, 100);
    for (const orderId of existing) {
      const purchase = await this.attribution.reconcilePurchase(merchantId, orderId);
      if (purchase?.fact.merchantId === merchantId && purchase.fact.orderId === orderId) await this.recordPayment(purchase.fact);
    }
    await this.repo.mutate(merchantId, [], current => {
      const next = Date.parse(until) >= now ? new Date(Math.max(Math.min(...dates), now - 2 * 86400000)).toISOString() : until;
      current.purchaseScan = { since: next, refreshAfter: existing.length === 100 ? existing.at(-1)! : null }; return { result: null };
    });
  }
}
