import { BadRequestException, Inject, Injectable, NotFoundException, Optional , Logger} from "@nestjs/common";
import type { CheckoutSettingsContext, ProgressiveOfferResponse, TrackEventRequest, TrackEventResponse } from "@zyon/shared-types";
import { evaluateDiscountOffer } from "@zyon/rules-engine";
import { createCheckoutEventEnvelope } from "../../domain/events/checkout-domain-event.js";
import { CHECKOUT_SESSION_REPOSITORY, type CheckoutSessionRepository } from "../../domain/ports/checkout-session.repository.port.js";
import { OUTBOX_REPOSITORY, type OutboxRepository } from "../../../../shared/messaging/ports/outbox.repository.port.js";
import { CHECKOUT_SETTINGS_PORT, type CheckoutSettingsPort } from "../../domain/ports/checkout-settings.port.js";
import { MERCHANT_RULES_REPOSITORY, type MerchantRulesRepository } from "../../../merchant/domain/ports/merchant-rules.repository.port.js";
import {
  CHECKOUT_INTERVENTION_LEDGER,
  type CheckoutInterventionLedgerPort
} from "../../domain/ports/checkout-intervention-ledger.port.js";
import { decideInterventions } from "../../domain/services/intervention-policy.service.js";
import {
  resolveProgressiveDiscountStage,
  selectProgressiveDiscountPercent
} from "../../domain/services/progressive-discount-policy.service.js";
import type { CheckoutSession } from "@zyon/shared-types";
import { NORMAL_COMMERCIAL_BENEFIT_EVENT } from "../../domain/contracts/normal-commercial-benefit-proof.schemas.js";
import { CorrelationIdStorage } from "../../../../shared/logger/correlation-id.storage.js";
import { RecordFunnelEventUseCase } from "../../../experiments/application/use-cases/record-funnel-event.use-case.js";
import { PAYMENT_REPOSITORY, type PaymentRepository } from "../../../payment/domain/ports/payment-repository.port.js";
import { CheckoutCommercialBenefitsService } from "../../../cashback/application/checkout-commercial-benefits.service.js";
import { WHATSAPP_RECOVERY_ORIGIN_EVENT } from "../../../storefront/domain/ports/storefront-telemetry.port.js";

@Injectable()
export class TrackCheckoutEventUseCase {
  private readonly logger = new Logger(TrackCheckoutEventUseCase.name);

  constructor(
    @Inject(CHECKOUT_SESSION_REPOSITORY) private readonly sessions: CheckoutSessionRepository,
    @Inject(OUTBOX_REPOSITORY) private readonly outbox: OutboxRepository,
    @Optional() @Inject(CHECKOUT_SETTINGS_PORT) private readonly checkoutSettings?: CheckoutSettingsPort,
    @Optional() @Inject(MERCHANT_RULES_REPOSITORY) private readonly merchantRepository?: MerchantRulesRepository,
    @Optional() @Inject(CHECKOUT_INTERVENTION_LEDGER)
    private readonly interventionLedger?: CheckoutInterventionLedgerPort,
    @Optional() private readonly recordFunnelEvent?: RecordFunnelEventUseCase,
    @Optional() @Inject(PAYMENT_REPOSITORY) private readonly payments?: PaymentRepository,
    @Optional() private readonly commercialBenefits?: CheckoutCommercialBenefitsService,
  ) {}

  async execute(input: TrackEventRequest): Promise<TrackEventResponse> {
    const session = await this.sessions.getSession(input.merchant_id, input.session_id);
    if (!session) {
      throw new NotFoundException("checkout_session_not_found");
    }
    // Completion is recorded by CompleteOrderUseCase after approved-payment validation.
    // Browser telemetry must never authorize conversion or reset abandonment state.
    if (String(input.event).startsWith("conversion_") || input.event === "order_completed" || input.event === "auth_identity_confirmed" || String(input.event) === "strategy_incentive_stage"
      || String(input.event) === NORMAL_COMMERCIAL_BENEFIT_EVENT || String(input.event) === "buyer_identity_detached"
      || String(input.event) === WHATSAPP_RECOVERY_ORIGIN_EVENT) {
      throw new BadRequestException("checkout_event_server_only");
    }
    await this.sessions.recordEvent(input.merchant_id, input.session_id, input.event, input.metadata);

    // Track funnel event for experiment if checkout_started
    if (input.event === 'checkout_started' && session.promptVariantId && this.recordFunnelEvent) {
      const timeFromStart = session.createdAt
        ? Math.round((Date.now() - new Date(session.createdAt).getTime()) / 1000)
        : undefined;
      await this.recordFunnelEvent.execute({
        merchantId: input.merchant_id,
        sessionId: input.session_id,
        stage: 'checkout_started',
        metadata: { timeFromStart },
      }).catch((err) => this.logger.warn(`Funnel event failed: ${err}`));
    }

    // Fetch the updated session once after recordEvent (which mutates abandonmentScore/triggerAgent).
    // Reuse that single fetch throughout this handler — avoids redundant round-trips on the hot path.
    const afterRecord = await this.sessions.getSession(input.merchant_id, input.session_id) ?? session;
    // Fetch settings once and reuse in both applyOperationalSettings and applyInterventionLedgerGate.
    const settingsCtx = await this.checkoutSettings?.getContext(input.merchant_id);
    const updated = await this.applyOperationalSettings(
      input.merchant_id,
      input.session_id,
      input.event,
      afterRecord,
      settingsCtx
    );
    const finalSession = await this.applyInterventionLedgerGate(
      input.merchant_id,
      input.session_id,
      input.event,
      updated,
      settingsCtx ?? undefined
    );
    await this.outbox.appendOutbox(
      createCheckoutEventEnvelope({
        eventType: "checkout.event.tracked",
        merchantId: input.merchant_id,
        payload: {
          session_id: input.session_id,
          event_name: input.event,
          metadata: input.metadata ?? {},
          previous_abandonment_score: session.abandonmentScore,
          next_abandonment_score: finalSession.abandonmentScore,
          trigger_agent: finalSession.triggerAgent
        },
        causationId: input.event
      })
    );
    if (finalSession.abandonmentScore !== session.abandonmentScore) {
      await this.outbox.appendOutbox(
        createCheckoutEventEnvelope({
          eventType: "checkout.abandonment.scored",
          merchantId: input.merchant_id,
          payload: {
            session_id: input.session_id,
            previous_score: session.abandonmentScore,
            next_score: finalSession.abandonmentScore,
            trigger_agent: finalSession.triggerAgent,
            reason: input.event
          },
          causationId: input.event
        })
      );
    }
    // Emit intervention_triggered event if decision to intervene was made
    // Allows CartRecovery scanner to react immediately (not wait 15 min)
    if (!session.triggerAgent && finalSession.triggerAgent) {
      await this.outbox.appendOutbox(
        createCheckoutEventEnvelope({
          eventType: "checkout.intervention_triggered",
          merchantId: input.merchant_id,
          payload: {
            session_id: input.session_id,
            abandonment_score: finalSession.abandonmentScore,
            reason: input.event
          },
          causationId: input.event
        })
      );
    }
    const progressiveOffer = await this.authorizeProgressiveOffer(input.event, finalSession, settingsCtx ?? undefined);
    if (input.event === "checkout_abandoned") {
      await this.outbox.appendOutbox(
        createCheckoutEventEnvelope({
          eventType: "checkout.abandoned",
          merchantId: input.merchant_id,
          payload: {
            session_id: input.session_id,
            abandonment_score: finalSession.abandonmentScore
          },
          causationId: input.event
        })
      );
      const abandonmentOffer = progressiveOffer ?? await this.authorizeFallbackAbandonmentOffer(finalSession);
      if (finalSession.customer?.phone && abandonmentOffer) {
        await this.outbox.appendOutbox(
          createCheckoutEventEnvelope({
            eventType: "whatsapp.message.requested",
            merchantId: input.merchant_id,
            payload: {
              session_id: input.session_id,
              phone: finalSession.customer.phone,
              template: "checkout_abandonment_discount",
              discount_percent: abandonmentOffer.approved_percent,
              message: `Voce deixou seu pedido no checkout. Mantive ${abandonmentOffer.approved_percent}% de desconto para voce fechar a compra agora.`
            },
            causationId: input.event
          })
        );
      }
    }
    return {
      received: true,
      abandonment_score: finalSession.abandonmentScore,
      trigger_agent: finalSession.triggerAgent,
      progressive_offer: progressiveOffer
    };
  }

  private async authorizeProgressiveOffer(
    eventName: TrackEventRequest["event"],
    session: CheckoutSession,
    settingsCtx: CheckoutSettingsContext | undefined
  ): Promise<ProgressiveOfferResponse | undefined> {
    if (!this.merchantRepository) return undefined;
    const stage = resolveProgressiveDiscountStage(eventName);
    const requested = selectProgressiveDiscountPercent(settingsCtx?.checkout_settings.progressive_discount, stage);
    if (!stage || requested <= 0) return undefined;
    const rules = await this.merchantRepository.getRules(session.merchantId);
    if (!rules || rules.couponBoxEnabled === false) return undefined;
    const evaluation = evaluateDiscountOffer(session.cart, rules, requested);
    if (!evaluation.approved || evaluation.value <= 0) return undefined;
    // Progressive discount is a TOTAL target, not additive.
    // If buyer already has a discount >= this stage's approved value, skip.
    const advancedCents = await this.commercialBenefits?.advancedDiscountCents(session);
    const currentDiscountPercent = session.cart.total > 0
      ? ((advancedCents == null ? session.cart.currentDiscount ?? 0 : advancedCents / 100) / session.cart.total) * 100
      : 0;
    if (evaluation.value <= currentDiscountPercent) return undefined;

    // Telemetry can arrive after the provider has created a payable Pix, or
    // while its outcome is uncertain. Never change that payment's quote.
    if (await this.payments?.hasCommittedPaymentForSession(session.merchantId, session.sessionId)) return undefined;

    // Persist the rules-engine-authorized discount to the session cart so the
    // payment intent (computed server-side from the session) charges the
    // discounted amount — not just surface it as a cosmetic banner value.
    const discountValue = Math.round(session.cart.total * (evaluation.value / 100) * 100) / 100;
    if (advancedCents != null && this.commercialBenefits) {
      try {
        const offer = { id: `progressive:${session.sessionId}:${stage}:${evaluation.value}`, merchantId: session.merchantId,
          sessionId: session.sessionId, approved: true, type: "discount_percent" as const, value: evaluation.value,
          reason: evaluation.reason, marginAfterOffer: evaluation.marginAfterOffer,
          expiresAt: new Date(Date.now() + 5 * 60000).toISOString() };
        await this.commercialBenefits.assertCanApplyAdvancedRule(session, offer);
        const applied = await this.commercialBenefits.applyAdvancedRule(session, offer);
        if (!applied) return undefined;
        return { stage, requested_percent: requested, approved_percent: evaluation.value, reason: evaluation.reason };
      } catch {
        this.logger.debug("progressive_combination_not_applied");
        return undefined;
      }
    }
    try {
      await this.sessions.saveSession({
        ...session,
        cart: {
          ...session.cart,
          currentDiscount: discountValue,
          commercialNudge: {
            kind: "progressive_discount",
            title: "Desconto progressivo aplicado",
            message: `${evaluation.value}% de desconto foi autorizado para este checkout.`,
            badge: `-${evaluation.value}%`,
            discountPercent: evaluation.value,
          },
        },
      });
    } catch {
      // A concurrent checkout change invalidates this offer. Never advertise
      // a discount that was not persisted for the payment to honor.
      return undefined;
    }

    return {
      stage,
      requested_percent: requested,
      approved_percent: evaluation.value,
      reason: evaluation.reason
    };
  }

  private async authorizeFallbackAbandonmentOffer(session: CheckoutSession): Promise<ProgressiveOfferResponse | undefined> {
    if (!this.merchantRepository) return undefined;
    if (await this.payments?.hasCommittedPaymentForSession(session.merchantId, session.sessionId)) return undefined;
    const rules = await this.merchantRepository.getRules(session.merchantId);
    if (!rules || rules.couponBoxEnabled === false) return undefined;
    const evaluation = evaluateDiscountOffer(session.cart, rules, rules.maxDiscountPercent);
    if (!evaluation.approved || evaluation.value <= 0) return undefined;
    return {
      stage: "abandoned_cart",
      requested_percent: rules.maxDiscountPercent,
      approved_percent: evaluation.value,
      reason: evaluation.reason
    };
  }

  private async applyInterventionLedgerGate(
    merchantId: string,
    sessionId: string,
    eventName: TrackEventRequest["event"],
    session: CheckoutSession,
    settingsCtx: CheckoutSettingsContext | undefined
  ): Promise<CheckoutSession> {
    if (!this.interventionLedger || !settingsCtx || !session.triggerAgent) {
      return session;
    }
    // Critical checkout failures already bypass the abandonment-score gate.
    // They must not spend the merchant's limited proactive-intervention budget.
    if (eventName === "payment_failed" || eventName === "checkout_abandoned") {
      return session;
    }
    const nowUnix = Math.floor(Date.now() / 1000);
    const count = await this.interventionLedger.countForSession(merchantId, sessionId);
    const last = await this.interventionLedger.lastOccurredAt(merchantId, sessionId);
    const pol = decideInterventions({
      proactiveEnabled: settingsCtx.checkout_settings.mode !== "manual_only",
      cooldownSeconds: settingsCtx.checkout_settings.cooldown_seconds,
      maxInterventionsPerSession: settingsCtx.checkout_settings.max_interventions_per_session,
      nowUnix,
      triggerAgentFromScore: session.triggerAgent,
      interventionCount: count,
      lastInterventionUnix: last
    });
    if (!pol.triggerAgent) {
      const next = { ...session, triggerAgent: false, updatedAt: new Date().toISOString() };
      await this.sessions.saveSession(next);
      return next;
    }
    await this.interventionLedger.record({
      merchantId,
      sessionId,
      occurredAtUnix: nowUnix,
      reason: "agent_trigger_allowed"
    });
    return session;
  }

  private async applyOperationalSettings(
    merchantId: string,
    sessionId: string,
    eventName: TrackEventRequest["event"],
    session: CheckoutSession,
    settingsCtx?: CheckoutSettingsContext | null
  ) {
    const settings = settingsCtx ?? await this.checkoutSettings?.getContext(merchantId);
    if (!settings) return session;
    const configured = settings.checkout_settings;
    const eventCanTrigger = configured.enabled_triggers.some((trigger) => trigger === eventName);

    // High-priority triggers bypass abandonment score — they represent
    // critical moments where the agent MUST intervene regardless of score.
    const HIGH_PRIORITY_TRIGGERS = new Set(["payment_failed", "checkout_abandoned"]);
    const bypassScore = HIGH_PRIORITY_TRIGGERS.has(eventName);

    const shouldTrigger =
      configured.mode !== "manual_only" &&
      eventCanTrigger &&
      (bypassScore || session.abandonmentScore >= configured.minimum_abandonment_score) &&
      (bypassScore || session.triggerAgent);
    const finalTrigger = shouldTrigger;
    if (session.triggerAgent === finalTrigger) return session;
    const next = { ...session, triggerAgent: finalTrigger, updatedAt: new Date().toISOString() };
    await this.sessions.saveSession(next);
    return next;
  }
}
