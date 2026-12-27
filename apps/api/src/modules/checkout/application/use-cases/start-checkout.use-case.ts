import { BadRequestException, Inject, Injectable, Logger, Optional, ServiceUnavailableException } from "@nestjs/common";
import type {
  StartCheckoutRequest,
  StartCheckoutResponse,
  SuggestedProduct
} from "@zyon/shared-types";
import { MERCHANT_REPOSITORY, type MerchantRepository } from "../../../merchant/domain/ports/merchant-repository.port.js";
import { CHECKOUT_SESSION_REPOSITORY, type CheckoutSessionRepository } from "../../domain/ports/checkout-session.repository.port.js";
import { CHECKOUT_SETTINGS_PORT, type CheckoutSettingsPort } from "../../domain/ports/checkout-settings.port.js";
import { MERCHANT_PLAN_PORT, type MerchantPlanPort } from "../../domain/ports/merchant-plan.port.js";
import { buildExperienceFromSession } from "../services/checkout-experience.service.js";
import { CashbackService } from "../../../cashback/application/cashback.service.js";
import { CHECKOUT_EXPERIENCE_CONFIG, type CheckoutExperienceConfig } from "../../domain/checkout-experience.config.js";
import {
  CHECKOUT_CROSS_SELL_RECOMMENDER,
  type CheckoutCrossSellRecommenderPort
} from "../../domain/ports/cross-sell-recommender.port.js";
import { DEFAULT_PLATFORM_FEE_BRL } from "../../../../shared/config/platform-fee.config.js";
import { checkoutPolicyLinks } from "../../../../shared/legal/store-policies.js";
import { BuyerResolutionService } from "../services/buyer-resolution.service.js";
import { BuyerContextService } from "../services/buyer-context.service.js";
import { CheckoutBootstrapService } from "../services/checkout-bootstrap.service.js";
import { InterventionRuleTextBuilder } from "../services/intervention-rule-text.builder.js";
import { CheckoutCartAuthorityService } from "../services/checkout-cart-authority.service.js";
import { unverifiedCustomerHints } from "../services/checkout-input-policy.js";
import type { TrustedCheckoutBuyer, TrustedWhatsAppCheckoutBuyer } from "../services/trusted-checkout-buyer.js";
import { OrderQuotaService } from "../../../payment/application/services/order-quota.service.js";
import {
  PAYMENT_PLATFORM_REPOSITORY,
  type PaymentPlatformRepository,
} from "../../../payment/domain/ports/payment-platform-repository.port.js";
import { isStripeConfigured } from "../../../payment/infrastructure/stripe-env.js";
import { stripeConnectionAllowsCharges } from "../../../payment/domain/stripe-charge-capability.js";
import {
  resolveCheckoutPaymentCapabilities,
  type CheckoutPaymentCapabilities,
} from "../../../payment/domain/checkout-payment-routing.js";
import type { MerchantStoreSettings } from "../../../merchant/domain/merchant.types.js";
import { PROMPT_EXPERIMENT_PORT, type PromptExperimentPort } from "../../domain/ports/prompt-experiment.port.js";
import { selectWeightedVariant } from "../../../../shared/experiments/weighted-variant-assignment.js";
import { ServiceSlotHoldsService, sessionSlotRequests } from "../../../../shared/bookings/service-slot-holds.service.js";
import { hasProfessionalServiceSelection } from "../../../../shared/bookings/service-checkout-selection.js";
import { paymentCartFingerprint } from "../../domain/services/payment-cart-fingerprint.js";
import type { ServiceCheckoutBookingCapability } from "../../../../shared/bookings/service-checkout-provenance.js";

@Injectable()
export class StartCheckoutUseCase {
  private readonly logger = new Logger(StartCheckoutUseCase.name);

  constructor(
    @Inject(CHECKOUT_SESSION_REPOSITORY) private readonly sessions: CheckoutSessionRepository,
    private readonly buyerResolution: BuyerResolutionService,
    private readonly buyerContext: BuyerContextService,
    private readonly bootstrap: CheckoutBootstrapService,
    private readonly ruleBuilder: InterventionRuleTextBuilder,
    @Optional() @Inject(CHECKOUT_SETTINGS_PORT) private readonly checkoutSettings?: CheckoutSettingsPort,
    @Optional() @Inject(MERCHANT_REPOSITORY) private readonly merchantRepository?: MerchantRepository,
    @Optional() @Inject(MERCHANT_PLAN_PORT) private readonly merchantPlan?: MerchantPlanPort,
    @Optional() @Inject(CHECKOUT_CROSS_SELL_RECOMMENDER) private readonly crossSell?: CheckoutCrossSellRecommenderPort,
    @Inject(CHECKOUT_EXPERIENCE_CONFIG) private readonly experienceConfig: CheckoutExperienceConfig = { platformFeeBrl: DEFAULT_PLATFORM_FEE_BRL },
    @Optional() private readonly cartAuthority?: CheckoutCartAuthorityService,
    private readonly orderQuota?: OrderQuotaService,
    @Optional() @Inject(PAYMENT_PLATFORM_REPOSITORY) private readonly paymentConnections?: PaymentPlatformRepository,
    @Optional() @Inject(PROMPT_EXPERIMENT_PORT) private readonly promptExperiment?: PromptExperimentPort,
    @Optional() private readonly serviceSlots?: ServiceSlotHoldsService,
    @Optional() private readonly cashback?: CashbackService,
  ) { }

  async execute(input: StartCheckoutRequest, trustedContext?: { serverChannel?: "storefront" | "whatsapp"; storefrontCartRef?: string; trustedBuyer?: TrustedCheckoutBuyer; requireBuyerProof?: boolean; refreshCart?: boolean;
    bookingCapability?: ServiceCheckoutBookingCapability;
    trustedWhatsAppBuyer?: TrustedWhatsAppCheckoutBuyer;
    trustedPhoneBuyer?: { globalUserId: string; phone: string; fullName?: string; email?: string } }): Promise<StartCheckoutResponse> {
    if (typeof input.merchant_id !== "string" || !input.merchant_id.trim()) {
      throw new BadRequestException("checkout_merchant_required");
    }
    await this.orderQuota?.assertCanAcceptNewSales(input.merchant_id, new Date(), {
      channel: trustedContext?.serverChannel, sessionId: input.session_id,
    });
    if (!this.cartAuthority) throw new ServiceUnavailableException("checkout_cart_authority_unavailable");
    const { global_user_id: _untrustedBuyerId, ...untrustedInput } = input as StartCheckoutRequest & { global_user_id?: unknown };
    const existing = input.session_id && !trustedContext?.refreshCart ? await this.sessions.getSession(input.merchant_id.trim(), input.session_id) : undefined;
    // Replay the persisted confirmation snapshot. Bootstrap below still checks
    // the channel's authenticated buyer and checkout capability binding.
    const committedService = existing && await this.serviceSlots?.isCommittedCheckout(existing) ? existing : undefined;
    input = {
      ...untrustedInput,
      merchant_id: input.merchant_id.trim(),
      cart: committedService ? committedService.cart : trustedContext?.storefrontCartRef
        ? trustedContext.refreshCart
          ? await this.cartAuthority.resolveRecoveredStorefront(input.merchant_id.trim(), input.cart, trustedContext.storefrontCartRef)
          : await this.cartAuthority.resolveStorefront(input.merchant_id.trim(), trustedContext.storefrontCartRef)
        : await this.cartAuthority.resolve(input.merchant_id.trim(), input.cart),
      customer: trustedContext?.trustedBuyer?.customer ?? trustedContext?.trustedWhatsAppBuyer?.customer ?? (trustedContext?.trustedPhoneBuyer
        ? { ...unverifiedCustomerHints(trustedContext.trustedPhoneBuyer), phone: trustedContext.trustedPhoneBuyer.phone, phone_verified: true, email_verified: false }
        : unverifiedCustomerHints(input.customer)),
      shipping: undefined,
    };
    const settings = await this.checkoutSettings?.getContext(input.merchant_id);
    const merchant = await this.merchantRepository?.getProfile(input.merchant_id);
    if (merchant?.budgetModeEnabled) throw new BadRequestException("budget_mode_requires_request");
    const paymentMethods = await this.resolvePaymentMethods(
      input.merchant_id,
      merchant?.stripeConnectAccountId,
      merchant?.storeSettings,
    );

    // Plano efetivo do merchant → gates de features no checkout:
    // - whiteLabel: badge "Powered by Zyon" só quando plano NÃO tem a feature.
    // - voiceCheckout: canal de voz só quando plano tem a feature (Growth+).
    // Starter (Free) e trial caem em Starter (effectiveBillingPlan).
    const { showBranding, voiceEnabled } = await this.merchantPlan?.resolveExperienceFlags(input.merchant_id) ?? { showBranding: true, voiceEnabled: false };
    const merchantRules = await this.merchantRepository?.getRules(input.merchant_id);
    // Only application-verified proof may provide the buyer identity. Browser
    // hints stay anonymous until this bridge or checkout OTP authenticates them.
    const globalUserId = trustedContext?.trustedBuyer?.globalUserId ?? trustedContext?.trustedWhatsAppBuyer?.globalUserId ?? trustedContext?.trustedPhoneBuyer?.globalUserId ?? (await this.buyerResolution.resolve({
      ...input,
      customer: undefined
    })).globalUserId;
    const enrichedInput = input;

    // Phase 2: Buyer Context
    const { agent, buyerIntent } = await this.buyerContext.load(input.merchant_id, globalUserId);

    // Phase 3: Checkout Bootstrap
    let { session, readonlyBookingReplay } = await this.bootstrap.bootstrap(enrichedInput, globalUserId, true, {
      serverChannel: trustedContext?.serverChannel,
      trustedBuyer: trustedContext?.trustedBuyer,
      trustedWhatsAppBuyer: trustedContext?.trustedWhatsAppBuyer,
      trustedPhoneBuyer: trustedContext?.trustedPhoneBuyer,
      requireBuyerProof: trustedContext?.requireBuyerProof,
      refreshCart: trustedContext?.refreshCart,
      ...(trustedContext?.bookingCapability ? { bookingCapability: trustedContext.bookingCapability } : {}),
    });
    if (!readonlyBookingReplay) session = await this.assignExperimentVariant(input.merchant_id, session);
    if (sessionSlotRequests(session).length && !this.serviceSlots) throw new ServiceUnavailableException("service_schedule_temporarily_unavailable");
    const professionalCheckout = hasProfessionalServiceSelection(session);
    const serviceCheckout = professionalCheckout ? trustedContext?.bookingCapability
      ? readonlyBookingReplay
        ? await this.serviceSlots!.prepareProfessionalCheckout(session, trustedContext.bookingCapability, { readonlyWinner: true })
        : await this.serviceSlots!.prepareProfessionalCheckout(session, trustedContext.bookingCapability)
      : await this.serviceSlots!.prepareProfessionalCheckout(session) : undefined;
    const serviceSlotHold = professionalCheckout ? serviceCheckout?.hold : await this.serviceSlots?.acquire(session);

    // Phase 4: Suggested Products
    const suggestedProducts = await this.resolveSuggestedProducts(input.merchant_id, session);

    // Build intervention rules from settings
    let advancedRules: string[] | undefined;
    try {
      const interventionConfig = await this.checkoutSettings?.getInterventionConfig(input.merchant_id);
      if (interventionConfig) {
        advancedRules = this.ruleBuilder.build(interventionConfig);
      }
    } catch { /* non-critical */ }

    return {
      conversation_id: session.conversationId,
      session_id: session.sessionId,
      ...(serviceSlotHold ? { service_slot_hold: serviceSlotHold } : {}),
      ...(serviceCheckout ? { service_checkout: { payment_mode: serviceCheckout.paymentMode,
        policy_version: serviceCheckout.policyVersion, requires_hold: serviceCheckout.requiresHold,
        cart_fingerprint: paymentCartFingerprint(session),
        selections: serviceCheckout.selections } } : {}),
      global_user_id: session.globalUserId,
      agent_enabled: settings?.checkout_settings.mode !== "manual_only",
      initial_mode: settings?.checkout_settings.mode === "proactive" ? "open" : "silent",
      tracking_token: `trk_${crypto.randomUUID()}`,
      experience: buildExperienceFromSession(session, {
        cashbackCents: await this.cashback?.checkoutCashbackCents(session),
        merchantName: merchant?.name,
        theme: merchant?.theme,
        agent,
        couponBoxEnabled: merchantRules?.couponBoxEnabled,
        rules: merchantRules,
        policies: checkoutPolicyLinks(merchant?.storeSettings, merchantRules?.policies, process.env.PUBLIC_STOREFRONT_URL || process.env.STOREFRONT_URL || "https://storefront.zyon-payments.com.br"),
        showBranding,
        voiceEnabled,
        serviceFee: this.experienceConfig.platformFeeBrl,
        suggestedProducts,
        stripeConnectAccountId: merchant?.stripeConnectAccountId,
        paymentMethods,
        cryptoPaymentsEnabled: !!(merchantRules as any)?.cryptoPayments?.enabled,
        cryptoPayments: (merchantRules as any)?.cryptoPayments ?? null,
        merchantRulesForWidget: merchantRules ? {
          maxDiscountPercent: merchantRules.maxDiscountPercent,
          allowFreeShipping: merchantRules.allowFreeShipping,
          allowShippingDiscount: merchantRules.allowShippingDiscount,
          freeShippingMinCartValue: merchantRules.freeShippingMinCartValue,
          maxShippingSubsidy: merchantRules.maxShippingSubsidy,
          maxPartialShippingDiscount: merchantRules.maxPartialShippingDiscount,
          offerExpirationMinutes: merchantRules.offerExpirationMinutes,
          blockedRegions: merchantRules.blockedRegions,
          brandVoice: merchantRules.brandVoice,
          originZip: merchantRules.originZip,
        } : undefined,
        advancedRules,
        visual: merchant?.theme ? {
          mode: (merchant.theme as any).mode,
          density: (merchant.theme as any).density,
          backgroundImageUrl: (merchant.theme as any).backgroundImageUrl,
          borderRadius: (merchant.theme as any).borderRadius,
          fontFamily: (merchant.theme as any).fontFamily,
          fontDisplay: (merchant.theme as any).fontDisplay,
        } : undefined,
      }),
      turns: session.chatHistory
    };
  }

  /** Read the same authoritative provider routes used by storefront checkout. */
  async getPaymentCapabilities(merchantId: string): Promise<CheckoutPaymentCapabilities> {
    const merchant = await this.merchantRepository?.getProfile(merchantId);
    return this.resolvePaymentMethods(merchantId, merchant?.stripeConnectAccountId, merchant?.storeSettings);
  }

  private async resolvePaymentMethods(
    merchantId: string,
    stripeConnectAccountId: string | null | undefined,
    storeSettings?: MerchantStoreSettings,
  ): Promise<CheckoutPaymentCapabilities> {
    // A database outage must not make the checkout claim that a payment rail is
    // usable. The payment-intent endpoint remains the final authority.
    if (!this.paymentConnections) {
      return resolveCheckoutPaymentCapabilities(storeSettings?.paymentRouting, {
        asaas: false,
        mercadoPagoPix: false,
        mercadoPagoHostedCard: false,
        stripeCard: Boolean(isStripeConfigured() && stripeConnectAccountId),
        asaasHostedCard: false,
      });
    }

    try {
      const [asaas, mercadopago, stripe] = await Promise.all([
        this.paymentConnections.getConnection(merchantId, "asaas"),
        this.paymentConnections.getConnection(merchantId, "mercadopago"),
        this.paymentConnections.getConnection(merchantId, "stripe"),
      ]);
      const asaasActive = asaas?.status === "active";
      // Mercado Pago is operational only when the signed webhook can reconcile
      // payment and refund events. It may still be connected in the dashboard
      // while the platform secret is missing.
      const mercadoPagoPixActive =
        mercadopago?.status === "active" &&
        Boolean(process.env.MERCADOPAGO_WEBHOOK_SECRET?.trim());
      const stripeCardActive =
        isStripeConfigured() &&
        stripeConnectionAllowsCharges(stripe) &&
        Boolean(stripe.externalAccountId || stripeConnectAccountId);

      return resolveCheckoutPaymentCapabilities(storeSettings?.paymentRouting, {
        asaas: asaasActive,
        mercadoPagoPix: mercadoPagoPixActive,
        mercadoPagoHostedCard: mercadoPagoPixActive,
        stripeCard: stripeCardActive,
        // The Asaas invoice page collects card data on Asaas, so Zyon never
        // receives a card number or CVV for this option.
        asaasHostedCard: asaasActive,
      });
    } catch {
      return resolveCheckoutPaymentCapabilities(storeSettings?.paymentRouting, {
        asaas: false,
        mercadoPagoPix: false,
        mercadoPagoHostedCard: false,
        stripeCard: false,
        asaasHostedCard: false,
      });
    }
  }

  private async assignExperimentVariant(merchantId: string, session: any) {
    if (!this.promptExperiment || session.promptVariantId || session.cohort === "holdout") return session;
    try {
      const running = await this.promptExperiment.findRunningExperiment(merchantId);
      const variant = running && selectWeightedVariant(session.sessionId, running.variants);
      if (!variant) return session;

      const assigned = { ...session, promptVariantId: variant.id };
      await this.sessions.saveSession(assigned);
      return assigned;
    } catch (error) {
      this.logger.warn({
        event: "checkout.experiment.assignment_failed",
        merchantId,
        sessionId: session.sessionId,
        error: error instanceof Error ? error.message : String(error),
      });
      return session;
    }
  }


  private async resolveSuggestedProducts(merchantId: string, session: any): Promise<SuggestedProduct[]> {
    if (!this.crossSell || session.cart.items.length === 0) return [];
    try {
      return await this.crossSell.suggest({
        merchant_id: merchantId,
        session_id: session.sessionId,
        cart: session.cart,
        touchpoint: "pre_payment"
      });
    } catch (error) {
      this.logger.warn({
        event: "checkout.cross_sell.initial_suggest_failed",
        merchantId,
        sessionId: session.sessionId,
        error: error instanceof Error ? error.message : String(error)
      });
      return [];
    }
  }
}
