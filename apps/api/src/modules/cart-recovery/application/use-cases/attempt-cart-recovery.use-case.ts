import { Logger } from "@nestjs/common";
import { RecoveryAttempt } from "../../domain/entities/recovery-attempt.entity.js";
import type { RecoveryAttemptRepositoryPort } from "../../domain/ports/recovery-attempt-repository.port.js";
import { AbandonmentReasonClassifier } from "../../domain/services/abandonment-reason-classifier.service.js";
import {
  RecoveryStrategySelector,
  type StrategySelectionInput,
} from "../../domain/services/recovery-strategy-selector.service.js";
import type { RecoveryStrategy } from "../../domain/values/recovery-strategy.js";
import type { CartRecoveryMessageSender } from "../../domain/ports/cart-recovery-message-sender.port.js";
import type { CampaignContactConsentService } from "../../../campaign-consent/campaign-contact-consent.service.js";

export interface AttemptCartRecoveryInput {
  merchantId: string;
  sessionId: string;
  globalUserId: string;
  abandonmentScore: number;
  events: string[];
  buyerHistory: StrategySelectionInput["buyerHistory"];
  merchantRules: StrategySelectionInput["merchantRules"];
  buyerPhone?: string;
  buyerEmail?: string;
  buyerName?: string;
  merchantName?: string;
  cartRef?: string | null;
  embedToken?: string | null;
  merchantCheckoutReturnUrl?: string | null;
  forcedStrategy?: RecoveryStrategy;
  lastBuyerActivityAt?: Date;
  assertDispatchAuthorized?: () => Promise<void>;
}

export interface Clock {
  now(): Date;
}

export type LinkGenerator = (
  checkoutReturnUrl: string | null | undefined,
  sessionId: string,
  cartRef?: string | null,
  embedToken?: string | null,
  merchantId?: string,
) => string | Promise<string>;

const MINIMUM_SCORE_THRESHOLD = 0.55;

function defaultLinkGenerator(
  checkoutReturnUrl: string | null | undefined,
  sessionId: string,
  cartRef?: string | null,
  embedToken?: string | null
): string {
  throw new Error("recovery_link_service_unavailable");
}

export class AttemptCartRecoveryUseCase {
  private readonly logger = new Logger(AttemptCartRecoveryUseCase.name);

  constructor(
    private readonly repository: RecoveryAttemptRepositoryPort,
    private readonly clock: Clock = { now: () => new Date() },
    private readonly messageSender?: CartRecoveryMessageSender,
    private readonly linkGenerator: LinkGenerator = defaultLinkGenerator,
    private readonly campaignConsent?: Pick<
      CampaignContactConsentService,
      "canContact"
    > &
      Partial<Pick<CampaignContactConsentService, "reserveCommercial">>
  ) {}

  async execute(
    input: AttemptCartRecoveryInput
  ): Promise<{ created: boolean; attemptId?: string }> {
    if (input.abandonmentScore < MINIMUM_SCORE_THRESHOLD) {
      return { created: false };
    }

    const reason = AbandonmentReasonClassifier.classify(input.events);

    // Merchant dashboard override wins; otherwise the algorithm selects.
    const strategy =
      input.forcedStrategy ??
      RecoveryStrategySelector.select({
        session: { abandonmentScore: input.abandonmentScore },
        buyerHistory: input.buyerHistory,
        merchantRules: input.merchantRules,
        abandonmentReason: reason,
      });

    if (strategy.type === "no_action" || strategy.type === "wait_and_retry") {
      return { created: false };
    }

    const canUseWhatsApp = await this.canContact(input, "whatsapp");
    const canUseEmail = await this.canContact(input, "email");
    if (this.messageSender && !canUseWhatsApp && !canUseEmail) {
      this.suppressed("no_authorized_channel");
      return { created: false };
    }
    // Resolve before claiming or dispatching: a link-generation failure is safe to retry.
    const link = this.messageSender ? await this.linkGenerator(
      input.merchantCheckoutReturnUrl, input.sessionId, input.cartRef, input.embedToken, input.merchantId,
    ) : "";
    if (this.messageSender && this.campaignConsent?.reserveCommercial && !await this.campaignConsent.reserveCommercial({
      merchantId: input.merchantId, globalUserId: input.globalUserId, dispatchKey: `recovery:${input.sessionId}:0`,
    })) {
      this.suppressed("commercial_limit_reached");
      return { created: false };
    }
    const attemptId = `rec_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const attempt = new RecoveryAttempt({
      id: attemptId,
      merchantId: input.merchantId,
      sessionId: input.sessionId,
      globalUserId: input.globalUserId,
      abandonmentReason: reason,
      abandonmentScore: input.abandonmentScore,
      strategy,
      channel: "none",
      sentAt: null,
      status: "pending",
      recoveredAt: null,
      recoveredOrderId: null,
      createdAt: this.clock.now(),
      lastBuyerActivityAt: input.lastBuyerActivityAt,
    });

    if (!(await this.repository.createIfAbsent(attempt))) {
      return { created: false };
    }

    const offerLine = strategyOfferLine(strategy);

    // The shared router owns connection/template validation and email fallback.
    // A contact address does not authorize a raw WhatsApp send or a second channel.
    if (this.messageSender && (canUseWhatsApp || canUseEmail)) {
      const greeting = input.buyerName ? `Olá, ${input.buyerName}!` : "Olá!";
      const storeLabel = input.merchantName ? ` na ${input.merchantName}` : "";
      const message = `${greeting}\nSeu carrinho${storeLabel} está te esperando.\n\n${offerLine}\n\nAcessar carrinho: ${link}`;
      let result: Awaited<ReturnType<CartRecoveryMessageSender["execute"]>>;
      try {
        result = await this.messageSender.execute({
          merchantId: input.merchantId,
          type: "cart_recovery",
          correlationId: attemptId,
          recoveryStep: 0,
          assertDispatchAuthorized: async (channel) => {
            await input.assertDispatchAuthorized?.();
            if (channel && !await this.canContact(input, channel)) throw new Error("recovery_contact_consent_changed");
          },
          toPhone: canUseWhatsApp ? input.buyerPhone : undefined,
          fallbackEmail: canUseEmail ? input.buyerEmail : undefined,
          variables: {
            buyerName: input.buyerName,
            storeName: input.merchantName,
            coupon:
              strategy.type === "offer_coupon"
                ? strategy.coupon_code
                : undefined,
            discountPercent:
              strategy.type === "offer_coupon"
                ? strategy.coupon_percent
                : strategy.type === "escalate_discount"
                ? strategy.value_percent
                : undefined,
            link,
          },
          freeformText: message,
          emailSubject: `${
            input.merchantName ? `[${input.merchantName}] ` : ""
          }Seu carrinho está te esperando`,
        });
      } catch (error) {
        // A thrown transport error may follow provider acceptance. Hold the
        // attempt for reconciliation; never retry or choose another channel here.
        await this.repository.save(attempt.withDeliveryMetadata({ reason: "provider_acceptance_unknown" }).markUnknown());
        this.logger.error("recovery: delivery outcome unknown", { sessionId: input.sessionId, reason: "provider_acceptance_unknown" });
        return { created: true, attemptId };
      }

      const channel = result.channel === "whatsapp_template" || result.channel === "email"
        ? result.channel : undefined;
      const recorded = attempt.withDeliveryMetadata({
        ...(result.messageId ? { providerMessageId: result.messageId } : {}),
        ...(result.reason ? { reason: result.reason } : {}),
        ...(result.fallbackReason ? { fallbackReason: result.fallbackReason } : {}),
      }, channel && result.status !== "skipped" ? result.templateRevision : undefined);
      if (result.status === "sent" && channel && result.messageId?.trim()) {
        await this.repository.save(recorded.markSent(this.clock.now(), channel));
      } else if (result.status === "uncertain" || result.status === "sent") {
        await this.repository.save(recorded.markUnknown(channel));
      } else if (result.status === "failed") {
        await this.repository.save(recorded.markFailed(channel));
      } else {
        this.suppressed(result.reason ?? "no_reachable_channel");
        await this.repository.save(recorded);
      }
      // Skips stay pending. No immediate retry, legacy sender or parallel email.
    }

    return { created: true, attemptId };
  }

  private suppressed(reason: string) {
    this.logger.debug("recovery: contact suppressed", {
      step: 0, reason: /^[a-z_]{1,80}$/.test(reason) ? reason : "dispatch_skipped",
    });
  }

  private async canContact(
    input: AttemptCartRecoveryInput,
    channel: "email" | "whatsapp"
  ): Promise<boolean> {
    if (channel === "email" && !input.buyerEmail) return false;
    if (channel === "whatsapp" && !input.buyerPhone) return false;
    // Direct construction in legacy unit tests has no Nest composition. Every
    // production composition injects this service and therefore fails closed.
    if (!this.campaignConsent) return true;
    try {
      return await this.campaignConsent.canContact({
        merchantId: input.merchantId,
        globalUserId: input.globalUserId,
        channel,
      });
    } catch {
      this.logger.warn("recovery: consent check unavailable", { step: 0, reason: "consent_check_unavailable" });
      return false;
    }
  }
}

/** Human-readable offer line per strategy, used in WhatsApp + email copy. */
function strategyOfferLine(strategy: RecoveryStrategy): string {
  switch (strategy.type) {
    case "offer_free_shipping":
      return "Confira as condições de frete disponíveis para seu carrinho na loja.";
    case "offer_coupon":
      return strategy.coupon_code
        ? `Confira se o cupom ${strategy.coupon_code} se aplica ao seu carrinho. A validade e as condições são verificadas no checkout.`
        : "Confira as condições disponíveis para seu carrinho no checkout.";
    case "personalized_cross_sell":
      return "Explore outros produtos da loja ao revisar seu carrinho.";
    case "escalate_discount":
      return "Confira as condições de compra disponíveis para seu carrinho.";
    case "advanced_rule":
      return "As condições da loja serão verificadas ao revisar seu carrinho.";
    default:
      return "Volte agora e finalize sua compra.";
  }
}
