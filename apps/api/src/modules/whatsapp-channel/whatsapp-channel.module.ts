import { WhatsAppDeliveryService } from "./application/services/whatsapp-delivery.service.js";
import { WhatsAppSupportOutboxConsumer } from "./application/services/whatsapp-support-outbox.consumer.js";
import { WhatsAppResumeOutboxConsumer } from "./application/services/whatsapp-resume-outbox.consumer.js";
import { WhatsAppSupportDeliveryService } from "./application/services/whatsapp-support-delivery.service.js";
import { SupportCaseAlertConsumer } from "../support/application/services/support-case-alert.consumer.js";
import { SupportCaseAlertDeliveryService } from "../support/application/services/support-case-alert-delivery.service.js";
import { WhatsAppDeliveryController } from "./presentation/http/whatsapp-delivery.controller.js";
import { WhatsAppPresentationController } from "./presentation/http/whatsapp-presentation.controller.js";
import { CheckoutModule } from "../checkout/checkout.module.js";
import { GetWhatsAppUsageUseCase } from "./application/use-cases/get-whatsapp-usage.use-case.js";
import { StorefrontModule } from "../storefront/storefront.module.js";
import { EmbedModule } from "../embed/embed.module.js";
import { CatalogModule } from "../catalog/catalog.module.js";
import { BuyerAccountRepositoryModule } from "../buyer-account/buyer-account-repository.module.js";
import { WhatsAppCheckoutIdentityService } from "./application/services/whatsapp-checkout-identity.service.js";
import { WhatsAppBuyerHubService } from "./application/services/whatsapp-buyer-hub.service.js";
import { WhatsAppHubAddressesService } from "./application/services/whatsapp-hub-addresses.service.js";
import { OrderQuotaService } from "../payment/application/services/order-quota.service.js";
import { PaymentModule } from "../payment/payment.module.js";
import { CouponsExecutionModule } from "../coupons/coupons-execution.module.js";
import { MerchantModule } from "../merchant/merchant.module.js";
import { WhatsAppCheckoutBenefitsService } from "./application/services/whatsapp-checkout-benefits.service.js";
import { WHATSAPP_CONVERSATION_PORT } from "./domain/ports/whatsapp-conversation.port.js";
import { CheckoutWhatsAppConversationAdapter } from "./infrastructure/adapters/checkout-whatsapp-conversation.adapter.js";
import { Module, forwardRef } from "@nestjs/common";
import { WhatsAppPostCartOfferService } from "./application/services/whatsapp-post-cart-offer.service.js";
import { AgentRuleReaderModule } from "../agent-rules/agent-rule-reader.module.js";
import { WhatsAppWebhookController } from "./presentation/http/whatsapp-webhook.controller.js";
import { WhatsAppConfigController } from "./presentation/http/whatsapp-config.controller.js";
import { HandleIncomingMessageUseCase } from "./application/use-cases/handle-incoming-message.use-case.js";
import { HandleMetaConversationUseCase } from "./application/use-cases/handle-meta-conversation.use-case.js";
import { HandleStatusUpdateUseCase } from "./application/use-cases/handle-status-update.use-case.js";
import { RouteToSessionUseCase } from "./application/use-cases/route-to-session.use-case.js";
import { SendWhatsAppResponseUseCase } from "./application/use-cases/send-whatsapp-response.use-case.js";
import { ConfigureWhatsAppUseCase } from "./application/use-cases/configure-whatsapp.use-case.js";
import { MessageDebouncerService } from "./application/services/message-debouncer.service.js";
import { BubbleWhatsSenderAdapter } from "./infrastructure/adapters/bubblewhats-sender.adapter.js";
import { TwilioSenderAdapter } from "./infrastructure/adapters/twilio-sender.adapter.js";
import { MetaCloudSenderAdapter } from "./infrastructure/adapters/meta-cloud-sender.adapter.js";
import { MetaCloudImageUploadAdapter } from "./infrastructure/adapters/meta-cloud-image-upload.adapter.js";
import { MetaUiCapabilitiesAdapter } from "./infrastructure/adapters/meta-ui-capabilities.adapter.js";
import { MetaNativeAssetsService } from "./application/services/meta-native-assets.service.js";
import { MetaInboundMediaAdapter } from "./infrastructure/adapters/meta-inbound-media.adapter.js";
import { MetaAudioTranscriptionService } from "./infrastructure/adapters/meta-audio-transcription.service.js";
import { MetaCatalogOrderAdapter } from "./infrastructure/adapters/meta-catalog-order.adapter.js";
import { TwilioDeduplicatorService } from "./infrastructure/services/twilio-deduplicator.service.js";
import { WHATSAPP_SENDER_PORT } from "./domain/ports/whatsapp-sender.port.js";
import { WHATSAPP_SESSION_REPOSITORY, type WhatsAppSessionRepository } from "./domain/ports/whatsapp-session-repository.port.js";
import { WHATSAPP_POST_SALE_CONTEXT_PORT } from "./domain/ports/whatsapp-post-sale-context.port.js";
import { WhatsAppPostSaleContextAdapter } from "./infrastructure/adapters/whatsapp-post-sale-context.adapter.js";
import { PrismaWhatsAppSessionRepository } from "./infrastructure/repositories/prisma-whatsapp-session.repository.js";
import { PersistenceModule, PRISMA_CLIENT } from "../../shared/persistence/persistence.module.js";
import type { PrismaClient } from "@prisma/client";
import { PostSaleModule } from "../post-sale/post-sale.module.js";
import { WhatsAppConfigModule } from "./whatsapp-config.module.js";
import { WhatsAppTemplatesModule } from "../whatsapp-templates/whatsapp-templates.module.js";
import { SubmitTemplatePackageUseCase } from "../whatsapp-templates/application/use-cases/submit-template-package.use-case.js";
import { TEMPLATE_PACKAGE_SUBMITTER } from "./domain/ports/template-package-submitter.port.js";
import { AcceptBubbleWhatsWebhookUseCase } from "./application/use-cases/accept-bubblewhats-webhook.use-case.js";
import { WhatsAppIdleJob } from "./application/services/whatsapp-idle.job.js";
import { WhatsAppWebhookWorker } from "./application/services/whatsapp-webhook-worker.service.js";
import { WHATSAPP_WEBHOOK_INBOX } from "./domain/ports/whatsapp-webhook-inbox.port.js";
import { PrismaWhatsAppWebhookInbox } from "./infrastructure/repositories/prisma-whatsapp-webhook-inbox.repository.js";
import { TWILIO_ONBOARDING, WHATSAPP_ONBOARDING_STORE } from "./domain/ports/whatsapp-onboarding.port.js";
import { TwilioOnboardingAdapter } from "./infrastructure/adapters/twilio-onboarding.adapter.js";
import { PrismaWhatsAppOnboardingStore } from "./infrastructure/repositories/prisma-whatsapp-onboarding.repository.js";
import { WHATSAPP_SIGNUP_AUTHORIZATION } from "./domain/ports/whatsapp-signup-authorization.port.js";
import { MetaSignupAuthorizationAdapter } from "./infrastructure/adapters/meta-signup-authorization.adapter.js";
import { BuyerAccountModule } from "../buyer-account/buyer-account.module.js";
import { WhatsAppHandoffModule } from "./whatsapp-handoff.module.js";
import { SupportModule } from "../support/support.module.js";
import { WhatsAppHumanIntakeService } from "./application/services/whatsapp-human-intake.service.js";
import { WhatsAppHumanMessageRouter } from "./application/services/whatsapp-human-message-router.js";

/**
 * Multi-tenant sender resolver.
 * Routes legacy BubbleWhats, legacy Twilio, or the official Meta Cloud API.
 */
export class MultiProviderSenderAdapter {
  constructor(
    private readonly bubblewhats: BubbleWhatsSenderAdapter,
    private readonly twilio: TwilioSenderAdapter,
    private readonly metaCloud: MetaCloudSenderAdapter,
  ) {}

  async sendText(msg: any) {
    if (msg.provider === "BUBBLEWHATS") return this.bubblewhats.sendText(msg);
    if (msg.provider === "META_CLOUD") return this.metaCloud.sendText(msg);
    return this.twilio.sendText(msg);
  }

  async sendMedia(msg: any) {
    if (msg.provider === "BUBBLEWHATS") return this.bubblewhats.sendMedia(msg);
    if (msg.provider === "META_CLOUD") return this.metaCloud.sendMedia(msg);
    return this.twilio.sendMedia(msg);
  }
}

import { WhatsAppServiceBookingAuthority } from "./application/services/whatsapp-service-booking-authority.js";
import { WhatsAppServiceBookingService } from "./application/services/whatsapp-service-booking.service.js";
import { WhatsAppTurnContext } from "./domain/services/whatsapp-turn-context.js";
import { ServiceBookingService } from "../checkout/application/service-booking.service.js";
import { ServiceSlotHoldsService } from "../../shared/bookings/service-slot-holds.service.js";

@Module({
  imports: [WhatsAppHandoffModule, forwardRef(() => SupportModule), forwardRef(() => BuyerAccountModule), forwardRef(() => CheckoutModule), forwardRef(() => StorefrontModule), forwardRef(() => EmbedModule), forwardRef(() => PaymentModule), CouponsExecutionModule, MerchantModule, BuyerAccountRepositoryModule, CatalogModule, PersistenceModule, WhatsAppConfigModule, WhatsAppTemplatesModule, AgentRuleReaderModule, forwardRef(() => PostSaleModule)],
  controllers: [WhatsAppWebhookController, WhatsAppConfigController, WhatsAppDeliveryController, WhatsAppPresentationController],
  providers: [
    WhatsAppCheckoutBenefitsService,
    GetWhatsAppUsageUseCase,
    WhatsAppDeliveryService,
    WhatsAppSupportOutboxConsumer,
    WhatsAppResumeOutboxConsumer,
    WhatsAppSupportDeliveryService,
    SupportCaseAlertConsumer,
    SupportCaseAlertDeliveryService,
    WhatsAppHumanIntakeService,
    WhatsAppHumanMessageRouter,
    HandleIncomingMessageUseCase,
    HandleMetaConversationUseCase,
    WhatsAppCheckoutIdentityService,
    { provide: WhatsAppServiceBookingAuthority,
      useFactory: (prisma: PrismaClient, turns: WhatsAppTurnContext, identity: WhatsAppCheckoutIdentityService, holds: ServiceSlotHoldsService) =>
        new WhatsAppServiceBookingAuthority(prisma, turns, identity, holds),
      inject: [PRISMA_CLIENT, WhatsAppTurnContext, WhatsAppCheckoutIdentityService, ServiceSlotHoldsService] },
    { provide: WhatsAppServiceBookingService,
      useFactory: (prisma: PrismaClient, authority: WhatsAppServiceBookingAuthority, booking: ServiceBookingService, holds: ServiceSlotHoldsService, sales: OrderQuotaService) =>
        new WhatsAppServiceBookingService(prisma, authority, booking, holds, undefined, sales),
      inject: [PRISMA_CLIENT, WhatsAppServiceBookingAuthority, ServiceBookingService, ServiceSlotHoldsService, OrderQuotaService] },
    WhatsAppBuyerHubService,
    WhatsAppHubAddressesService,
    WhatsAppPostCartOfferService,
    { provide: WHATSAPP_CONVERSATION_PORT, useClass: CheckoutWhatsAppConversationAdapter },
    HandleStatusUpdateUseCase,
    RouteToSessionUseCase,
    SendWhatsAppResponseUseCase,
    ConfigureWhatsAppUseCase,
    { provide: TWILIO_ONBOARDING, useClass: TwilioOnboardingAdapter },
    { provide: WHATSAPP_ONBOARDING_STORE, useClass: PrismaWhatsAppOnboardingStore },
    { provide: WHATSAPP_SIGNUP_AUTHORIZATION, useClass: MetaSignupAuthorizationAdapter },
    AcceptBubbleWhatsWebhookUseCase,
    WhatsAppWebhookWorker,
    WhatsAppIdleJob,

    // Services
    MessageDebouncerService,
    TwilioDeduplicatorService,
    BubbleWhatsSenderAdapter,
    TwilioSenderAdapter,
    MetaCloudSenderAdapter,
    MetaCloudImageUploadAdapter,
    MetaUiCapabilitiesAdapter,
    MetaNativeAssetsService,
    MetaInboundMediaAdapter,
    MetaAudioTranscriptionService,
    MetaCatalogOrderAdapter,
    {
      provide: WHATSAPP_SENDER_PORT,
      useFactory: (bw: BubbleWhatsSenderAdapter, tw: TwilioSenderAdapter, meta: MetaCloudSenderAdapter) => {
        return new MultiProviderSenderAdapter(bw, tw, meta);
      },
      inject: [BubbleWhatsSenderAdapter, TwilioSenderAdapter, MetaCloudSenderAdapter],
    },
    { provide: WHATSAPP_SESSION_REPOSITORY, useClass: PrismaWhatsAppSessionRepository },
    { provide: TEMPLATE_PACKAGE_SUBMITTER, useExisting: SubmitTemplatePackageUseCase },
    {
      provide: WHATSAPP_POST_SALE_CONTEXT_PORT,
      useFactory: (repo: WhatsAppSessionRepository) => new WhatsAppPostSaleContextAdapter(repo),
      inject: [WHATSAPP_SESSION_REPOSITORY],
    },
    { provide: WHATSAPP_WEBHOOK_INBOX, useClass: PrismaWhatsAppWebhookInbox },
  ],
  exports: [SendWhatsAppResponseUseCase, WHATSAPP_POST_SALE_CONTEXT_PORT, WhatsAppConfigModule, MetaCloudSenderAdapter, TwilioSenderAdapter],
})
export class WhatsAppChannelModule {}
