import { Prisma, type PrismaClient } from "@prisma/client";
import { validConversion } from "../domain/entities/checkout-settings.entity.js";
import type { CheckoutSettings } from "@zyon/shared-types";
import type { CheckoutSettingsRepository } from "../domain/ports/checkout-settings-repository.port.js";
import { OptimisticConcurrencyError } from "../../../shared/http/http-contract.errors.js";

export class PrismaCheckoutSettingsRepository implements CheckoutSettingsRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async get(merchantId: string): Promise<CheckoutSettings | undefined> {
    const row = await this.prisma.checkoutSetting.findUnique({ where: { merchantId } });
    return row ? toCheckoutSettings(row) : undefined;
  }

  async save(
    settings: CheckoutSettings,
    expectedUpdatedAt?: string | null,
  ): Promise<CheckoutSettings> {
    if (expectedUpdatedAt === null) {
      await this.prisma.checkoutSetting.createMany({ data: [toCreate(settings)], skipDuplicates: true });
      return toCheckoutSettings(await this.prisma.checkoutSetting.findUniqueOrThrow({
        where: { merchantId: settings.merchantId },
      }));
    }
    if (expectedUpdatedAt) {
      // Advance even if two writes fall in the same millisecond. Return the
      // winning document in the same statement, before another editor can save.
      const previous = new Date(expectedUpdatedAt);
      const data = toUpdate(settings);
      if (data.updatedAt <= previous) data.updatedAt = new Date(previous.getTime() + 1);
      const [updated] = await this.prisma.checkoutSetting.updateManyAndReturn({
        where: { merchantId: settings.merchantId, updatedAt: previous },
        data,
      });
      if (!updated) throw new OptimisticConcurrencyError();
      return toCheckoutSettings(updated);
    }

    const row = await this.prisma.checkoutSetting.upsert({
      where: { merchantId: settings.merchantId },
      create: toCreate(settings),
      update: toUpdate(settings)
    });
    return toCheckoutSettings(row);
  }

  async delete(merchantId: string): Promise<void> {
    await this.prisma.checkoutSetting.deleteMany({ where: { merchantId } });
  }
}

function toCreate(settings: CheckoutSettings) {
  return {
    merchantId: settings.merchantId,
    createdAt: new Date(settings.createdAt),
    ...toUpdate(settings)
  };
}

function toUpdate(settings: CheckoutSettings) {
  return {
    conversion: settings.conversion ? settings.conversion as unknown as Prisma.InputJsonValue : Prisma.DbNull,
    mode: settings.mode,
    widgetBehavior: settings.widgetBehavior as unknown as Prisma.InputJsonValue,
    interventionPolicy: settings.interventionPolicy as unknown as Prisma.InputJsonValue,
    triggerRules: settings.triggerRules as unknown as Prisma.InputJsonValue,
    suppressionRules: settings.suppressionRules as unknown as Prisma.InputJsonValue,
    handoff: settings.handoff as unknown as Prisma.InputJsonValue,
    advancedRules: settings.advancedRules as unknown as Prisma.InputJsonValue,
    updatedAt: new Date(settings.updatedAt)
  };
}

function toCheckoutSettings(row: {
  merchantId: string;
  mode: string;
  widgetBehavior: unknown;
  interventionPolicy: unknown;
  triggerRules: unknown;
  suppressionRules: unknown;
  handoff: unknown;
  conversion?: unknown;
  advancedRules: unknown;
  createdAt: Date;
  updatedAt: Date;
}): CheckoutSettings {
  return {
    ...(validConversion(row.conversion) && { conversion: row.conversion }),
    merchantId: row.merchantId,
    mode: row.mode as CheckoutSettings["mode"],
    widgetBehavior: row.widgetBehavior as CheckoutSettings["widgetBehavior"],
    interventionPolicy: row.interventionPolicy as CheckoutSettings["interventionPolicy"],
    triggerRules: row.triggerRules as CheckoutSettings["triggerRules"],
    suppressionRules: row.suppressionRules as CheckoutSettings["suppressionRules"],
    handoff: row.handoff as CheckoutSettings["handoff"],
    advancedRules: (row.advancedRules as CheckoutSettings["advancedRules"]) ?? [],
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString()
  };
}
