import { MERCHANT_AGENT_RULE_READER, type MerchantAgentRuleReaderPort } from "../../../agent-rules/domain/ports/merchant-agent-rule-reader.port.js";
import { Inject, Injectable } from "@nestjs/common";
import type { PrismaClient } from "@prisma/client";
import { PRISMA_CLIENT } from "../../../../shared/persistence/persistence.module.js";
import { isBillingFeatureEnabled } from "../../../payment/domain/billing-plans.js";
import type { StorefrontConfigQueryPort, StorefrontConfigSnapshot } from "../../domain/ports/storefront-config-query.port.js";
import { resolveStorePolicies } from "../../../../shared/legal/store-policies.js";

@Injectable()
export class PrismaStorefrontConfigQueryRepository implements StorefrontConfigQueryPort {
  constructor(
    @Inject(PRISMA_CLIENT) private readonly prisma: PrismaClient,
    @Inject(MERCHANT_AGENT_RULE_READER) private readonly agentRules: MerchantAgentRuleReaderPort,
  ) {}

  async findPublicConfig(identifier: string): Promise<StorefrontConfigSnapshot | null> {
    let merchant = null;
    let resolvedSubscription: {
      status: string;
      trialEndsAt: Date | null;
      stripePriceId: string | null;
      planKey: string | null;
    } | null | undefined;
    if (identifier.includes(".")) {
      const domain = await this.prisma.merchantDomain.findUnique({
        where: { domain: identifier },
        select: { merchantId: true, verified: true, ownershipVerifiedAt: true },
      });
      if (domain?.verified && domain.ownershipVerifiedAt) {
        resolvedSubscription = await this.prisma.merchantBillingSubscription.findUnique({
          where: { merchantId: domain.merchantId },
          select: { status: true, trialEndsAt: true, stripePriceId: true, planKey: true },
        });
        if (isBillingFeatureEnabled(resolvedSubscription, "customDomain")) {
          merchant = await this.prisma.merchant.findUnique({ where: { id: domain.merchantId } });
        }
      }
    }
    if (!merchant) merchant = await this.prisma.merchant.findUnique({ where: { storeSlug: identifier } });
    if (!merchant) return null;
    return this.snapshot(merchant, resolvedSubscription);
  }

  async findMerchantConfig(merchantId: string): Promise<StorefrontConfigSnapshot | null> {
    const merchant = await this.prisma.merchant.findUnique({ where: { id: merchantId } });
    return merchant ? this.snapshot(merchant) : null;
  }

  private async snapshot(merchant: any, resolvedSubscription?: { status: string; trialEndsAt: Date | null; stripePriceId: string | null; planKey: string | null } | null): Promise<StorefrontConfigSnapshot> {

    const [subscription, agentRule, merchantRules, stories, checkoutSettings, legacyPolicies] = await Promise.allSettled([
      resolvedSubscription === undefined
        ? this.prisma.merchantBillingSubscription.findUnique({
          where: { merchantId: merchant.id },
          select: { status: true, trialEndsAt: true, stripePriceId: true, planKey: true },
        })
        : Promise.resolve(resolvedSubscription),
      this.agentRules.findForMerchant(merchant.id),
      this.prisma.merchantRule.findUnique({ where: { merchantId: merchant.id }, select: { quickReplies: true } }),
      this.prisma.storyCategory.findMany({
        where: { merchantId: merchant.id, isArchived: false },
        include: { stories: {
          where: { merchantId: merchant.id, isArchived: false, isPublished: true },
          omit: { internalName: true, isPublished: true },
          orderBy: { sortOrder: "asc" },
        } },
        orderBy: { sortOrder: "asc" },
      }),
      this.prisma.checkoutSetting.findUnique({ where: { merchantId: merchant.id }, select: { mode: true } }),
      this.prisma.merchantPolicy.findUnique({ where: { merchantId: merchant.id } }),
    ]);

    return {
      publishedPolicies: resolveStorePolicies(merchant.storeSettings, settledValue(legacyPolicies)),
      policiesAvailable: legacyPolicies.status === "fulfilled",
      merchant: { id: merchant.id, name: merchant.name, businessMode: merchant.businessMode, theme: merchant.theme, storeCategory: merchant.storeCategory, storeSettings: merchant.storeSettings, budgetModeEnabled: merchant.budgetModeEnabled },
      subscriptionStatus: settledValue(subscription)?.status,
      checkoutMode: settledValue(checkoutSettings)?.mode,
      agentRule: settledValue(agentRule) ?? undefined,
      quickReplies: settledValue(merchantRules)?.quickReplies,
      stories: settledValue(stories) ?? [],
    };
  }
}

function settledValue<T>(result: PromiseSettledResult<T>): T | undefined {
  return result.status === "fulfilled" ? result.value : undefined;
}
