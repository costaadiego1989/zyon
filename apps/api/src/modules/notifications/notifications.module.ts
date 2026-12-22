import { WHATSAPP_RENEWAL } from "./domain/ports/whatsapp-renewal.port.js";
import { WhatsAppRenewalJob } from "./application/services/whatsapp-renewal.job.js";
import { WHATSAPP_RENEWAL } from "./domain/ports/whatsapp-renewal.port.js";
import { PrismaWhatsAppRenewalRepository } from "./infrastructure/repositories/prisma-whatsapp-renewal.repository.js";
import { ServiceAppointmentEventsConsumer } from "./application/service-appointment-events.consumer.js";
import { MarketplaceOperationalAlertService } from "./application/services/marketplace-operational-alert.service.js";
import { MarketplaceOperationalAlertJob } from "./application/services/marketplace-operational-alert.job.js";
import { MarketplaceOperationalAlertSender } from "./infrastructure/adapters/marketplace-operational-alert.sender.js";
import { MarketplaceOperationalAlertMetrics } from "./infrastructure/marketplace-operational-alert.metrics.js";
import { PrismaMarketplaceOperationalAlertRepository } from "./infrastructure/repositories/prisma-marketplace-operational-alert.repository.js";
import { MarketplaceOperationalAlertController } from "./presentation/http/marketplace-operational-alert.controller.js";
import { DigitalFulfillmentService } from "./application/services/digital-fulfillment.service.js";
import { DigitalDownloadLinkService } from "./domain/services/digital-download-link.service.js";
import { DigitalDeliveryListener } from "./presentation/listeners/digital-delivery.listener.js";
import { DigitalDownloadController } from "./presentation/http/digital-download.controller.js";
import { AuthModule } from "../auth/auth.module.js";
import { AccountWelcomeListener } from "./presentation/listeners/account-welcome.listener.js";
import { ReturnNoticeJob } from "./application/services/return-notice.job.js";
import { ReturnNoticeSender } from "./infrastructure/adapters/return-notice.sender.js";
import { PrismaReturnNoticeRepository } from "./infrastructure/repositories/prisma-return-notice.repository.js";
import { PlanNoticeJob } from "./application/services/plan-notice.job.js";
import { PlanNoticeSender } from "./infrastructure/adapters/plan-notice.sender.js";
import { PrismaPlanNoticeRepository } from "./infrastructure/repositories/prisma-plan-notice.repository.js";
import { forwardRef, Module } from "@nestjs/common";
import { EMAIL_SENDER_PORT } from "./domain/ports/email-sender.port.js";
import { WHATSAPP_SENDER_PORT } from "./domain/ports/whatsapp-sender.port.js";
import { ResendEmailAdapter } from "./infrastructure/adapters/resend-email.adapter.js";
import { BubbleWhatsAdapter } from "./infrastructure/adapters/bubblewhats.adapter.js";
import { NOTIFICATION_WHATSAPP_SENDER } from "./application/ports/notification-whatsapp-sender.port.js";
import { OrderNotificationWhatsAppAdapter } from "./infrastructure/adapters/order-notification-whatsapp.adapter.js";
import { SendOrderConfirmationUseCase } from "./application/use-cases/send-order-confirmation.use-case.js";
import { SendOrderShippedUseCase } from "./application/use-cases/send-order-shipped.use-case.js";
import { SendOrderDeliveredUseCase } from "./application/use-cases/send-order-delivered.use-case.js";
import { SendReturnApprovedUseCase } from "./application/use-cases/send-return-approved.use-case.js";
import { OrderTrackingNotificationListener } from "./presentation/listeners/order-tracking-notification.listener.js";
import { NotificationListener } from "./presentation/listeners/notification.listener.js";
import { MerchantNotificationController } from "./presentation/http/merchant-notification.controller.js";
import { PersistenceModule } from "../../shared/persistence/persistence.module.js";
import { MERCHANT_NOTIFICATION_INBOX_PORT } from "./domain/ports/merchant-notification-inbox.port.js";
import { PrismaMerchantNotificationInboxRepository } from "./infrastructure/repositories/prisma-merchant-notification-inbox.repository.js";
import { ManageMerchantNotificationInboxUseCase } from "./application/use-cases/manage-merchant-notification-inbox.use-case.js";
import { SendMerchantOrderNotificationUseCase } from "./application/use-cases/send-merchant-order-notification.use-case.js";
import { PaymentModule } from "../payment/payment.module.js";
import { WhatsAppTemplatesModule } from "../whatsapp-templates/whatsapp-templates.module.js";
import {
  ORDER_QUOTA_NOTICE_REPOSITORY,
  ORDER_QUOTA_NOTICE_SENDER,
  ORDER_QUOTA_NOTICE_VALIDITY,
} from "./domain/ports/order-quota-notice.port.js";
import { PrismaOrderQuotaNoticeRepository } from "./infrastructure/repositories/prisma-order-quota-notice.repository.js";
import { OrderQuotaNoticeSenderAdapter } from "./infrastructure/adapters/order-quota-notice.sender.js";
import { OrderQuotaNoticeValidityService } from "./application/services/order-quota-notice-validity.service.js";
import { DeliverOrderQuotaNoticeUseCase } from "./application/use-cases/deliver-order-quota-notice.use-case.js";
import { OrderQuotaNoticeDeliveryJob } from "./application/services/order-quota-notice-delivery.job.js";
import { BudgetRequestNotificationJob } from "./application/services/budget-request-notification.job.js";
import { BillingAdminNoticeJob } from "./application/services/billing-admin-notice.job.js";
import { BudgetRequestNotificationSender } from "./infrastructure/adapters/budget-request-notification.sender.js";
import { PrismaBudgetRequestNotificationRepository } from "./infrastructure/repositories/prisma-budget-request-notification.repository.js";
import { PAID_ORDER_RECEIPT_READER } from "./application/ports/paid-order-receipt-reader.port.js";
import { PrismaPaidOrderReceiptReader } from "./infrastructure/repositories/prisma-paid-order-receipt.reader.js";
import { SendPaidOrderReceiptCorrectionUseCase } from "./application/use-cases/send-paid-order-receipt-correction.use-case.js";

@Module({
  imports: [PersistenceModule, forwardRef(() => PaymentModule), WhatsAppTemplatesModule, AuthModule],
  controllers: [MerchantNotificationController, DigitalDownloadController, MarketplaceOperationalAlertController],
  providers: [
    ServiceAppointmentEventsConsumer,
    MarketplaceOperationalAlertService,
    MarketplaceOperationalAlertJob,
    MarketplaceOperationalAlertSender,
    MarketplaceOperationalAlertMetrics,
    PrismaMarketplaceOperationalAlertRepository,
    { provide: DigitalDownloadLinkService, useFactory: () => new DigitalDownloadLinkService() },
    DigitalFulfillmentService,
    DigitalDeliveryListener,
    AccountWelcomeListener,
    {
      provide: EMAIL_SENDER_PORT,
      useClass: ResendEmailAdapter,
    },
    {
      provide: WHATSAPP_SENDER_PORT,
      useClass: BubbleWhatsAdapter,
    },
    { provide: NOTIFICATION_WHATSAPP_SENDER, useClass: OrderNotificationWhatsAppAdapter },
    { provide: PAID_ORDER_RECEIPT_READER, useClass: PrismaPaidOrderReceiptReader },
    SendPaidOrderReceiptCorrectionUseCase,
    SendOrderConfirmationUseCase,
    SendOrderShippedUseCase,
    SendOrderDeliveredUseCase,
    SendReturnApprovedUseCase,
    NotificationListener,
    OrderTrackingNotificationListener,
    ManageMerchantNotificationInboxUseCase,
    SendMerchantOrderNotificationUseCase,
    PrismaOrderQuotaNoticeRepository,
    { provide: ORDER_QUOTA_NOTICE_REPOSITORY, useExisting: PrismaOrderQuotaNoticeRepository },
    { provide: ORDER_QUOTA_NOTICE_SENDER, useClass: OrderQuotaNoticeSenderAdapter },
    { provide: ORDER_QUOTA_NOTICE_VALIDITY, useClass: OrderQuotaNoticeValidityService },
    DeliverOrderQuotaNoticeUseCase,
    OrderQuotaNoticeDeliveryJob,
    PrismaBudgetRequestNotificationRepository,
    BudgetRequestNotificationSender,
    BudgetRequestNotificationJob,
    BillingAdminNoticeJob,
    PrismaReturnNoticeRepository, ReturnNoticeSender, ReturnNoticeJob,
    WhatsAppRenewalJob, PrismaWhatsAppRenewalRepository,
    { provide: WHATSAPP_RENEWAL, useExisting: PrismaWhatsAppRenewalRepository },
    PlanNoticeJob, PlanNoticeSender, PrismaPlanNoticeRepository,
    { provide: MERCHANT_NOTIFICATION_INBOX_PORT, useClass: PrismaMerchantNotificationInboxRepository },
  ],
  exports: [
    PAID_ORDER_RECEIPT_READER,
    SendPaidOrderReceiptCorrectionUseCase,
    EMAIL_SENDER_PORT,
    WHATSAPP_SENDER_PORT,
    SendOrderConfirmationUseCase,
    SendOrderShippedUseCase,
    SendOrderDeliveredUseCase,
    SendReturnApprovedUseCase,
  ],
})
export class NotificationsModule {}
