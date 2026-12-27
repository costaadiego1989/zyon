import { BadRequestException, ConflictException, Inject, Injectable, Logger, Optional, ServiceUnavailableException } from "@nestjs/common";
import { WHATSAPP_CONFIG_REPOSITORY, type WhatsAppChannelConfigEntity, type WhatsAppConfigRepository } from "../../domain/ports/whatsapp-config-repository.port.js";
import { WHATSAPP_ONBOARDING_STORE, TwilioOnboardingError, type OnboardingLease, type WhatsAppOnboardingStore } from "../../domain/ports/whatsapp-onboarding.port.js";
import { TEMPLATE_PACKAGE_SUBMITTER, type TemplatePackageSubmitter } from "../../domain/ports/template-package-submitter.port.js";
import { WHATSAPP_SIGNUP_AUTHORIZATION, type MetaCloudAuthorizedAssets, type WhatsAppSignupAuthorization } from "../../domain/ports/whatsapp-signup-authorization.port.js";
import { OrderQuotaService } from "../../../payment/application/services/order-quota.service.js";
import { randomInt } from "node:crypto";
import { MetaNativeAssetsService } from "../services/meta-native-assets.service.js";

import { authorizationDeadline } from "../../../../shared/whatsapp/authorization-deadline.js";

export interface ConnectViaEmbeddedSignupInput {
  merchantId: string;
  code: string;
  wabaId: string;
  phoneNumberId: string;
}

/** Official Meta Cloud API onboarding for an individual merchant WABA. */
@Injectable()
export class ConfigureWhatsAppUseCase {
  private readonly logger = new Logger(ConfigureWhatsAppUseCase.name);

  constructor(
    @Inject(WHATSAPP_CONFIG_REPOSITORY) private readonly configRepo: WhatsAppConfigRepository,
    @Inject(WHATSAPP_ONBOARDING_STORE) private readonly store: WhatsAppOnboardingStore,
    @Inject(WHATSAPP_SIGNUP_AUTHORIZATION) private readonly authorization: WhatsAppSignupAuthorization,
    @Inject(OrderQuotaService) private readonly sales: OrderQuotaService,
    @Optional() @Inject(TEMPLATE_PACKAGE_SUBMITTER) private readonly templatePackage?: TemplatePackageSubmitter,
    @Optional() private readonly nativeAssets?: MetaNativeAssetsService,
  ) {}

  settings() {
    const appId = process.env.META_EMBEDDED_SIGNUP_APP_ID ?? process.env.META_APP_ID ?? "";
    const configId = process.env.META_EMBEDDED_SIGNUP_CONFIGURATION_ID ?? "";
    return { configured: Boolean(appId && configId && process.env.META_APP_SECRET && process.env.META_WEBHOOK_VERIFY_TOKEN), appId, configId };
  }

  async connection(merchantId: string) { return this.view(await this.configRepo.findByMerchantId(merchantId)); }

  private view(config: WhatsAppChannelConfigEntity | null) {
    const expiry = config?.provider === "META_CLOUD" && config.status === "ACTIVE"
      ? authorizationDeadline(config.credentials.tokenExpiresAt) : null;
    const expired = expiry !== null && expiry.getTime() <= Date.now();
    const missingRegistration = config?.provider === "META_CLOUD" && config.status === "ACTIVE" && config.credentials.registrationStatus !== "REGISTERED";
    return {
      provider: config?.provider ?? "META_CLOUD",
      ...(expiry ? { authorizationExpiresAt: expiry.toISOString() } : {}),
      status: expired ? "expired" : missingRegistration ? "provisioning" : config?.status.toLowerCase() ?? "disconnected",
      enabled: expired || missingRegistration ? false : config?.enabled ?? false,
      whatsappNumber: config?.whatsappNumber ?? null,
      connectedAt: config?.connectedAt ?? null,
      onboardingError: config?.credentials.onboardingError ?? null,
    };
  }

  private async exclusive(merchantId: string, fn: (lease: OnboardingLease) => Promise<void>, renewing = false) {
    const lease = await this.store.claim(merchantId);
    if (!lease) throw new ConflictException("whatsapp_onboarding_in_progress");
    try {
      await fn(lease);
      return this.view(lease.config);
    } catch (error) {
      if (!(error instanceof TwilioOnboardingError)) throw error;
      if (renewing && lease.config.provider === "META_CLOUD" && lease.config.status === "ACTIVE") {
        this.logger.warn("whatsapp_renewal_not_completed");
        return { ...this.view(lease.config), error: error.code };
      }
      await this.store.save(lease, {
        enabled: false,
        status: error.uncertain ? "PROVISIONING" : "ERROR",
        credentials: { ...lease.config.credentials, onboardingError: error.code },
      });
      this.logger.warn(`Meta Cloud onboarding: ${error.code}`);
      return { ...this.view(lease.config), error: error.code };
    } finally {
      await this.store.release(lease);
    }
  }

  async connectViaEmbeddedSignup(input: ConnectViaEmbeddedSignupInput) {
    if (!input.code?.trim() || !/^\d{5,40}$/.test(input.wabaId) || !/^\d{5,40}$/.test(input.phoneNumberId)) {
      throw new BadRequestException("whatsapp_invalid_signup");
    }
    if (!this.settings().configured) return { status: "PLATFORM_NOT_CONFIGURED" };

    return this.exclusive(input.merchantId, async lease => {
      const previous = lease.config;
      const credentials = previous.credentials;
      if (previous.enabled && previous.provider !== "META_CLOUD") {
        throw new TwilioOnboardingError("WHATSAPP_CONNECTION_REVIEW_REQUIRED");
      }
      if (credentials.wabaId && credentials.wabaId !== input.wabaId) {
        throw new ConflictException("whatsapp_identity_change_requires_support");
      }

      if (previous.status !== "ACTIVE") {
        await this.sales.assertCanAcceptNewSales(input.merchantId, new Date(), { channel: "whatsapp" });
      }
      const authorized = await this.authorization.authorize(input);
      if (previous.whatsappNumber && previous.whatsappNumber !== authorized.whatsappNumber.slice(1)) {
        throw new ConflictException("whatsapp_identity_change_requires_support");
      }
      await this.persistAuthorizedConnection(lease, authorized);
      await this.subscribe(lease, previous.status === "ACTIVE" && previous.enabled);
    }, true);
  }

  private async persistAuthorizedConnection(lease: OnboardingLease, authorized: MetaCloudAuthorizedAssets) {
    const { tokenExpiresAt: _priorDeadline, ...previous } = lease.config.credentials;
    const desiredEnabled = lease.config.status === "ACTIVE" ? lease.config.enabled : true;
    await this.store.save(lease, {
      provider: "META_CLOUD",
      whatsappNumber: authorized.whatsappNumber.slice(1),
      status: "PROVISIONING",
      enabled: false,
      credentials: {
        ...previous,
        onboardingVersion: 3,
        wabaId: authorized.wabaId,
        phoneNumberId: authorized.phoneNumberId,
        accessToken: authorized.accessToken,
        ...(authorized.tokenExpiresAt ? { tokenExpiresAt: authorized.tokenExpiresAt.toISOString() } : {}),
        subscriptionStatus: "PENDING",
        registrationStatus: authorized.phoneRegistered ? "REGISTERED" : "PENDING",
        desiredEnabled,
        onboardingError: null,
      },
    });
  }

  private assets(config: WhatsAppChannelConfigEntity): MetaCloudAuthorizedAssets {
    const credentials = config.credentials;
    const accessToken = typeof credentials.accessToken === "string" ? credentials.accessToken : "";
    const wabaId = typeof credentials.wabaId === "string" ? credentials.wabaId : "";
    const phoneNumberId = typeof credentials.phoneNumberId === "string" ? credentials.phoneNumberId : "";
    const number = config.whatsappNumber;
    if (!accessToken || !/^\d{5,40}$/.test(wabaId) || !/^\d{5,40}$/.test(phoneNumberId) || !number) {
      throw new TwilioOnboardingError("META_CREDENTIALS_UNAVAILABLE");
    }
    return { accessToken, wabaId, phoneNumberId, whatsappNumber: `+${number}` };
  }

  private async subscribe(lease: OnboardingLease, renewingEnabled: boolean) {
    await this.authorization.subscribe(this.assets(lease.config));
    await this.store.save(lease, {
      credentials: { ...lease.config.credentials, subscriptionStatus: "SUBSCRIBED" },
    });
    await this.activateRegisteredPhone(lease, lease.config.credentials.registrationStatus === "REGISTERED", renewingEnabled);
  }

  private async activateRegisteredPhone(lease: OnboardingLease, registered: boolean, renewingEnabled = false) {
    const activateTemplates = lease.config.status !== "ACTIVE";
    if (!registered) {
      if (lease.config.credentials.registrationStatus === "REGISTERING") {
        // An interrupted POST is reconciled with a provider read before any retry.
        throw new TwilioOnboardingError("META_REGISTRATION_UNKNOWN", true);
      }
      const storedPin = lease.config.credentials.registrationPin;
      const pin = typeof storedPin === "string" && /^\d{6}$/.test(storedPin)
        ? storedPin : String(randomInt(0, 1_000_000)).padStart(6, "0");
      await this.store.save(lease, {
        status: "PROVISIONING", enabled: false,
        credentials: { ...lease.config.credentials, registrationPin: pin, registrationStatus: "REGISTERING" },
      });
      try {
        await this.authorization.registerPhone(this.assets(lease.config), pin);
      } catch (error) {
        if (error instanceof TwilioOnboardingError && error.code !== "META_REGISTRATION_UNKNOWN") {
          await this.store.save(lease, { credentials: { ...lease.config.credentials, registrationStatus: "PENDING" } });
        }
        throw error;
      }
    }
    // Renewing the already active number keeps support and opt-outs available.
    if (!renewingEnabled && !lease.config.enabled && lease.config.credentials.desiredEnabled !== false) {
      await this.sales.assertCanAcceptNewSales(lease.config.merchantId, new Date(), { channel: "whatsapp" });
    }
    await this.store.save(lease, {
      status: "ACTIVE",
      enabled: lease.config.credentials.desiredEnabled !== false,
      ...(lease.config.connectedAt ? {} : { connectedAt: new Date() }),
      credentials: { ...lease.config.credentials, registrationStatus: "REGISTERED", subscriptionStatus: "SUBSCRIBED", onboardingError: null },
    });
    if (activateTemplates && this.templatePackage) {
      void this.registerTemplatePackage(lease.config.merchantId);
    }
    this.nativeAssets?.enqueue(lease.config.merchantId, lease.config.id);
  }

  async refresh(merchantId: string) {
    return this.exclusive(merchantId, async lease => {
      if (lease.config.status === "DISCONNECTED") return;
      if (lease.config.provider !== "META_CLOUD" || lease.config.credentials.onboardingVersion !== 3) {
        throw new TwilioOnboardingError("WHATSAPP_CONNECTION_REVIEW_REQUIRED");
      }
      if (!await this.authorization.isSubscribed(this.assets(lease.config))) {
        throw new TwilioOnboardingError("META_SUBSCRIPTION_NOT_CONFIRMED");
      }
      const registered = await this.authorization.isPhoneRegistered(this.assets(lease.config));
      await this.activateRegisteredPhone(lease, registered);
    });
  }

  private async registerTemplatePackage(merchantId: string) {
    try {
      const outcome = await this.templatePackage?.execute(merchantId);
      this.logger.log(`Meta template registration requested for connected merchant ${merchantId}`, outcome);
    } catch {
      // The WABA connection is valid independently of the template package.
      // The durable lifecycle monitor will reconcile any persisted rows.
      this.logger.warn(`Meta template package registration failed for merchant ${merchantId}`);
    }
  }

  async disconnect(merchantId: string) {
    return this.exclusive(merchantId, async lease => {
      const { accessToken: _token, tokenExpiresAt: _expiresAt, desiredEnabled: _enabled, ...rest } = lease.config.credentials;
      await this.store.save(lease, {
        enabled: false,
        status: "DISCONNECTED",
        credentials: { ...rest, subscriptionStatus: "DISCONNECTED", onboardingError: null },
      });
    });
  }

  async setEnabled(merchantId: string, enabled: boolean) {
    return this.exclusive(merchantId, async lease => {
      if (enabled && lease.config.status !== "ACTIVE") throw new ConflictException("whatsapp_not_active");
      if (enabled) await this.sales.assertCanAcceptNewSales(merchantId, new Date(), { channel: "whatsapp" });
      if (lease.config.provider === "BUBBLEWHATS") {
        if (enabled && !lease.config.webhookSecret?.trim()) throw new ServiceUnavailableException("whatsapp_webhook_secret_required");
        await this.store.save(lease, { enabled });
        return;
      }
      if (lease.config.provider !== "META_CLOUD") throw new TwilioOnboardingError("WHATSAPP_CONNECTION_REVIEW_REQUIRED");
      if (enabled && lease.config.credentials.registrationStatus !== "REGISTERED") throw new TwilioOnboardingError("META_PHONE_NOT_REGISTERED");
      await this.store.save(lease, { enabled, credentials: { ...lease.config.credentials, desiredEnabled: enabled } });
    });
  }
}
