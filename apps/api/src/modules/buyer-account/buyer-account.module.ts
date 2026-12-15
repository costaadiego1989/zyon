import { RedisWebAuthnChallengePersistence } from "./infrastructure/redis-webauthn-challenge.persistence.js";
import { Module, forwardRef, Logger } from "@nestjs/common";
import { AccountWelcomeModule } from "../account-welcome/account-welcome.module.js";
import { DigitalAccessModule } from "../digital-access/digital-access.module.js";
import { BuyerDigitalAccessController } from "./presentation/http/buyer-digital-access.controller.js";
import type { PrismaClient } from "@prisma/client";
import type { Redis } from "ioredis";
import { AuthModule } from "../auth/auth.module.js";
import { PasswordHasher } from "../auth/domain/services/password-hasher.service.js";
import { SMS_PROVIDER } from "./domain/ports/sms.port.js";
import { EMAIL_OTP_PROVIDER } from "./domain/ports/email-otp.port.js";
import { BubbleWhatsSmsSender } from "./infrastructure/bubblewhats-sms-sender.js";
import { ResendEmailOtpSender } from "./infrastructure/resend-email-otp-sender.js";
import { REDIS_CLIENT_TOKEN } from "../../shared/cache/redis.module.js";
import { SendBuyerEmailCodeUseCase } from "./application/use-cases/send-buyer-email-code.use-case.js";
import { VerifyBuyerEmailCodeUseCase } from "./application/use-cases/verify-buyer-email-code.use-case.js";
import { VerifyBuyerEmailLoginUseCase } from "./application/use-cases/verify-buyer-email-login.use-case.js";
import { RegisterBuyerUseCase } from "./application/use-cases/register-buyer.use-case.js";
import { RegisterBuyerWithRateLimitUseCase } from "./application/use-cases/register-buyer-with-rate-limit.use-case.js";
import { BUYER_REGISTRATION_RATE_LIMITER } from "./domain/ports/buyer-registration-rate-limiter.port.js";
import { BuyerRegistrationRateLimiter } from "./domain/services/buyer-registration-rate-limiter.service.js";
import { LoginBuyerUseCase } from "./application/use-cases/login-buyer.use-case.js";
import { LoginBuyerFromSessionUseCase } from "./application/use-cases/login-buyer-from-session.use-case.js";
import { GetBuyerProfileUseCase } from "./application/use-cases/get-buyer-profile.use-case.js";
import { UpdateBuyerProfileUseCase } from "./application/use-cases/update-buyer-profile.use-case.js";
import { ChangeBuyerPasswordUseCase } from "./application/use-cases/change-buyer-password.use-case.js";
import { GetBuyerPurchasesUseCase } from "./application/use-cases/get-buyer-purchases.use-case.js";
import { UpsertBuyerAgentUseCase } from "./application/use-cases/upsert-buyer-agent.use-case.js";
import { EnableM2mAgentUseCase } from "./application/use-cases/enable-m2m-agent.use-case.js";
import { RevokeM2mAgentUseCase } from "./application/use-cases/revoke-m2m-agent.use-case.js";
import { GetBuyerSummaryUseCase } from "./application/use-cases/get-buyer-summary.use-case.js";
import { GetBuyerLoyaltyUseCase } from "./application/use-cases/get-buyer-loyalty.use-case.js";
import { SendBuyerPhoneCodeUseCase } from "./application/use-cases/send-buyer-phone-code.use-case.js";
import { VerifyBuyerPhoneCodeUseCase } from "./application/use-cases/verify-buyer-phone-code.use-case.js";
import { GetBuyerPreferencesUseCase } from "./application/use-cases/get-buyer-preferences.use-case.js";
import { UpdateBuyerPreferencesUseCase } from "./application/use-cases/update-buyer-preferences.use-case.js";
import { WebAuthnRegisterOptionsUseCase } from "./application/use-cases/webauthn-register-options.use-case.js";
import { WebAuthnRegisterVerifyUseCase } from "./application/use-cases/webauthn-register-verify.use-case.js";
import { WebAuthnLoginOptionsUseCase } from "./application/use-cases/webauthn-login-options.use-case.js";
import { WebAuthnLoginVerifyUseCase } from "./application/use-cases/webauthn-login-verify.use-case.js";
import { BuyerJwtService } from "./domain/services/buyer-jwt.service.js";
import { EmailVerificationReceiptService } from "./domain/services/email-verification-receipt.service.js";
import { M2mTokenService } from "./domain/services/m2m-token.service.js";
import { WebAuthnChallengeService } from "./domain/services/webauthn-challenge.service.js";
import { WebAuthnVerifierService } from "./domain/services/webauthn-verifier.service.js";
import { BuyerJwtAuthGuard } from "./presentation/http/buyer-jwt-auth.guard.js";
import { BuyerAccountController } from "./presentation/http/buyer-account.controller.js";
import { BuyerAgentController } from "./presentation/http/buyer-agent.controller.js";
import { BuyerHubController } from "./presentation/http/buyer-hub.controller.js";
import { BuyerWebAuthnController } from "./presentation/http/buyer-webauthn.controller.js";
import { BuyerPreferencesController } from "./presentation/http/buyer-preferences.controller.js";
import { BuyerIntentController } from "./presentation/http/buyer-intent.controller.js";
import { BuyerPrivacyController } from "./presentation/http/buyer-privacy.controller.js";
import { BuyerReviewsController } from "./presentation/http/buyer-reviews.controller.js";
import { BuyerAddressesController } from "./presentation/http/buyer-addresses.controller.js";
import {
  ListBuyerAddressesUseCase,
  AddBuyerAddressUseCase,
  UpdateBuyerAddressUseCase,
  DeleteBuyerAddressUseCase,
} from "./application/use-cases/list-buyer-addresses.use-case.js";
import { GetBuyerIntentProfileUseCase } from "./application/use-cases/get-buyer-intent-profile.use-case.js";
import { GetBuyerBenefitsUseCase } from "./application/use-cases/get-buyer-benefits.use-case.js";
import { ListBuyerReviewsUseCase } from "./application/use-cases/list-buyer-reviews.use-case.js";
import { ListBuyerConversationsUseCase } from "./application/use-cases/buyer-conversation.use-cases.js";
import { GetBuyerConversationUseCase } from "./application/use-cases/buyer-conversation.use-cases.js";
import { RateBuyerConversationMessageUseCase } from "./application/use-cases/buyer-conversation.use-cases.js";
import { DeleteBuyerAccountUseCase } from "./application/use-cases/delete-buyer-account.use-case.js";
import { ExportBuyerDataUseCase } from "./application/use-cases/export-buyer-data.use-case.js";
import { BuyerAccountRepositoryModule } from "./buyer-account-repository.module.js";
import { CheckoutModule } from "../checkout/checkout.module.js";
import { SelfCheckoutModule } from "../self-checkout/self-checkout.module.js";
import { BuyerPurchaseHistoryModule } from "../buyer-purchase-history/buyer-purchase-history.module.js";
import { IntegrationsModule } from "../integrations/integrations.module.js";
import { WhatsAppTemplatesModule } from "../whatsapp-templates/whatsapp-templates.module.js";
import { MerchantModule } from "../merchant/merchant.module.js";
import { OTP_STORE } from "./domain/ports/otp-store.port.js";
import { WEBAUTHN_CREDENTIAL_STORE } from "./domain/ports/webauthn-credential.port.js";
import { BUYER_ACCOUNT_PRISMA_CLIENT } from "./buyer-account.tokens.js";
import { PrismaOtpStore } from "./infrastructure/prisma-otp-store.js";
import { RedisOtpStore } from "./infrastructure/redis-otp-store.js";
import { PrismaWebAuthnCredentialRepository } from "./infrastructure/prisma-webauthn-credential.repository.js";
import { LinkBuyerWhatsAppUseCase } from "./application/use-cases/link-buyer-whatsapp.use-case.js";
import { BuyerWhatsAppLinkController } from "./presentation/http/buyer-whatsapp-link.controller.js";
import { BuyerChannelIdentityModule } from "./buyer-channel-identity.module.js";
import { BuyerInboundWhatsAppLinkUseCase } from "./application/use-cases/buyer-inbound-whatsapp-link.use-case.js";

@Module({
  imports: [DigitalAccessModule, AccountWelcomeModule, WhatsAppTemplatesModule, AuthModule, BuyerAccountRepositoryModule, BuyerPurchaseHistoryModule, forwardRef(() => CheckoutModule), IntegrationsModule, SelfCheckoutModule, MerchantModule, BuyerChannelIdentityModule],
  controllers: [BuyerDigitalAccessController, BuyerAccountController, BuyerAgentController, BuyerHubController, BuyerWebAuthnController, BuyerPreferencesController, BuyerIntentController, BuyerPrivacyController, BuyerReviewsController, BuyerAddressesController, BuyerWhatsAppLinkController],
  providers: [
    BuyerInboundWhatsAppLinkUseCase,
    LinkBuyerWhatsAppUseCase,
    RegisterBuyerUseCase,
    RegisterBuyerWithRateLimitUseCase,
    {
      provide: BUYER_REGISTRATION_RATE_LIMITER,
      useFactory: () => new BuyerRegistrationRateLimiter(),
    },
    LoginBuyerUseCase,
    LoginBuyerFromSessionUseCase,
    GetBuyerProfileUseCase,
    UpdateBuyerProfileUseCase,
    ChangeBuyerPasswordUseCase,
    GetBuyerPurchasesUseCase,
    UpsertBuyerAgentUseCase,
    EnableM2mAgentUseCase,
    RevokeM2mAgentUseCase,
    GetBuyerSummaryUseCase,
    GetBuyerLoyaltyUseCase,
    ListBuyerConversationsUseCase,
    GetBuyerConversationUseCase,
    RateBuyerConversationMessageUseCase,
    DeleteBuyerAccountUseCase,
    ExportBuyerDataUseCase,
    SendBuyerPhoneCodeUseCase,
    VerifyBuyerPhoneCodeUseCase,
    SendBuyerEmailCodeUseCase,
    VerifyBuyerEmailCodeUseCase,
    VerifyBuyerEmailLoginUseCase,
    EmailVerificationReceiptService,
    GetBuyerPreferencesUseCase,
    UpdateBuyerPreferencesUseCase,
    GetBuyerIntentProfileUseCase,
    GetBuyerBenefitsUseCase,
    ListBuyerReviewsUseCase,
    ListBuyerAddressesUseCase,
    AddBuyerAddressUseCase,
    UpdateBuyerAddressUseCase,
    DeleteBuyerAddressUseCase,
    // WhatsApp OTP delivery via BubbleWhats
    {
      provide: SMS_PROVIDER,
      useFactory: () => new BubbleWhatsSmsSender({
        baseUrl: process.env.BUBBLEWHATS_API_URL,
        token: process.env.BUBBLEWHATS_TOKEN,
      }),
    },
    {
      provide: EMAIL_OTP_PROVIDER,
      useFactory: () => new ResendEmailOtpSender({
        apiKey: process.env.RESEND_API_KEY,
        fromEmail: process.env.RESEND_NOREPLY_EMAIL || process.env.RESEND_FROM_EMAIL,
      }),
    },
    // WebAuthn dependencies
    {
      provide: WebAuthnChallengeService,
      useFactory: (redis: Redis | null) => new WebAuthnChallengeService(new RedisWebAuthnChallengePersistence(redis)),
      inject: [REDIS_CLIENT_TOKEN],
    },
    {
      provide: WebAuthnVerifierService,
      useFactory: (config: { rpId: string; origin: string }) => new WebAuthnVerifierService(config),
      inject: ["WebAuthnVerifierConfig"],
    },
    WebAuthnRegisterOptionsUseCase,
    WebAuthnRegisterVerifyUseCase,
    WebAuthnLoginOptionsUseCase,
    WebAuthnLoginVerifyUseCase,
    BuyerJwtService,
    BuyerJwtAuthGuard,
    M2mTokenService,
    PasswordHasher,
    {
      provide: OTP_STORE,
      useFactory: (redis: Redis | null, prisma: PrismaClient) => {
        if (redis) {
          return new RedisOtpStore(redis);
        }
        // Fallback to Prisma if Redis is not available (tests / dev without Redis)
        const logger = new Logger("OtpStoreFactory");
        logger.warn("Redis not available for OTP store; falling back to Prisma");
        return new PrismaOtpStore(prisma);
      },
      inject: [REDIS_CLIENT_TOKEN, BUYER_ACCOUNT_PRISMA_CLIENT],
    },
    {
      provide: WEBAUTHN_CREDENTIAL_STORE,
      useFactory: (prisma: PrismaClient) => new PrismaWebAuthnCredentialRepository(prisma),
      inject: [BUYER_ACCOUNT_PRISMA_CLIENT],
    },
    {
      provide: "WebAuthnRpMetadata",
      useValue: {
        rpId: process.env.WEBAUTHN_RP_ID || "localhost",
        rpName: process.env.WEBAUTHN_RP_NAME || "Zyon",
      },
    },
    {
      provide: "WebAuthnVerifierConfig",
      useValue: {
        rpId: process.env.WEBAUTHN_RP_ID || "localhost",
        origin: process.env.WEBAUTHN_ORIGIN || "http://localhost:3001",
      },
    },
  ],
  exports: [BuyerInboundWhatsAppLinkUseCase, BuyerJwtService, BuyerJwtAuthGuard, BuyerAccountRepositoryModule],
})
export class BuyerAccountModule {}
