import { Inject, Injectable, NotFoundException, Optional } from "@nestjs/common";
import type { PrismaClient } from "@prisma/client";
import { PRISMA_CLIENT } from "../../../../shared/persistence/persistence.module.js";
import { MERCHANT_REPOSITORY, type MerchantRepository } from "../../../merchant/domain/ports/merchant-repository.port.js";
import { catalogOffers } from "../../../storefront/infrastructure/tool-handlers/shopping-recommendation.handler.js";
import type { ProductEntity } from "../../domain/entities/product.entity.js";
import type { ProductRepositoryPort } from "../../domain/ports/product-repository.port.js";

import { CHECKOUT_SETTINGS_REPOSITORY, type CheckoutSettingsRepository } from "../../../checkout-settings/domain/ports/checkout-settings-repository.port.js";
import { productRuleNotices } from "../../../storefront/domain/services/advanced-rule-notices.js";
import type { AdvancedRule } from "../../../checkout/domain/services/advanced-rule-evaluator.service.js";
import { ServiceSlotHoldsService } from "../../../../shared/bookings/service-slot-holds.service.js";
import { publicServiceSchedule, type PublicServiceSchedule } from "../../domain/services/service-schedule.js";

export interface PublicStorefrontProduct {
  serviceSchedule?: PublicServiceSchedule;
  ruleNotices?: Array<{ ruleId?: string; message: string }>;
  id: string;
  name: string;
  description?: string;
  type: string;
  price: number;
  originalPrice?: number;
  discountPercent?: number;
  currency: string;
  image?: string;
  images: string[];
  inStock: boolean;
  rating?: number;
  reviewCount?: number;
  variants: Array<{ id: string; value: string }>;
}

/**
 * Public catalog projection for the buyer storefront.
 *
 * This deliberately exposes only sellable data. Merchant-only fields such as
 * cost, barcode, stock quantities and product metadata stay behind the
 * authenticated catalog controller.
 */
@Injectable()
export class ListPublicStorefrontProductsUseCase {
  constructor(
    @Inject("ProductRepositoryPort") private readonly products: ProductRepositoryPort,
    @Optional() @Inject(CHECKOUT_SETTINGS_REPOSITORY) private readonly settings?: CheckoutSettingsRepository,
    @Optional() private readonly serviceSlots?: ServiceSlotHoldsService,
    @Optional() @Inject(PRISMA_CLIENT) private readonly prisma?: PrismaClient,
    @Optional() @Inject(MERCHANT_REPOSITORY) private readonly merchants?: MerchantRepository,
  ) {}

  async execute(input: {
    merchantId: string;
    query?: string;
    categoryId?: string;
    cursor?: string;
    limit?: number;
  }): Promise<{ products: PublicStorefrontProduct[]; nextCursor?: string }> {
    const limit = Math.max(1, Math.min(input.limit ?? 10, 50));
    const page = await this.products.search({
      merchantId: input.merchantId,
      query: input.query?.trim() || undefined,
      categoryId: input.categoryId,
      cursor: input.cursor,
      limit,
      isActiveOnly: true,
    });

    const rules = (await this.settings?.get(input.merchantId))?.advancedRules ?? [];
    return {
      products: await this.project(input.merchantId, page.products.filter(product => product.isActive && product.merchantId === input.merchantId), rules as AdvancedRule[]),
      nextCursor: page.nextCursor,
    };
  }

  async get(merchantId: string, productId: string): Promise<PublicStorefrontProduct> {
    const product = await this.products.findById(merchantId, productId);
    if (!product || !product.isActive || product.merchantId !== merchantId) throw new NotFoundException("storefront_product_not_found");
    const rules = (await this.settings?.get(merchantId))?.advancedRules ?? [];
    return (await this.project(merchantId, [product], rules as AdvancedRule[]))[0]!;
  }

  private async project(merchantId: string, products: ProductEntity[], rules: AdvancedRule[]) {
    const projected = await Promise.all(products.map(product => this.toPublicProduct(product, rules)));
    if (!this.prisma || !this.merchants) return projected;
    const offers = await catalogOffers({ prisma: this.prisma, merchantRepo: this.merchants },
      { merchantId, sessionId: "public-catalog" }, products.map((p, i) => ({
        id: p.id, name: p.name, type: p.type === "digital" || p.type === "service" || p.type === "food" ? p.type : "physical", price: p.defaultVariant?.basePriceInCents ?? 0,
        inStock: projected[i]!.inStock, variants: p.variants.filter(v => v.isActive).map(v => ({
          id: v.id, sku: v.sku, basePriceInCents: v.basePriceInCents,
          stockQuantity: v.stockQuantity, stockReserved: v.stockReserved,
        })),
      })));
    return projected.map(p => {
      const offer = offers.get(p.id);
      if (!offer?.originalPrice || p.currency !== "BRL") return p;
      return { ...p, price: offer.price / 100, originalPrice: offer.originalPrice / 100, discountPercent: offer.discountPercent };
    });
  }

  private async toPublicProduct(product: ProductEntity, rules: AdvancedRule[]): Promise<PublicStorefrontProduct> {
    const sellableVariants = product.variants.filter((variant) => variant.isActive);
    const firstVariant = sellableVariants[0];
    const serviceSchedule = product.type === "service" && firstVariant && publicServiceSchedule(product.metadata)
      ? await this.serviceSlots?.availability(product.merchantId, firstVariant.id, product.metadata) : undefined;
    const images = sellableVariants
      .flatMap((variant) => variant.media)
      .filter((media) => media.type === "IMAGE")
      .sort((a, b) => a.order - b.order)
      .map((media) => media.url);
    const inStock = product.type === "digital" || product.type === "service"
      ? sellableVariants.length > 0
      : sellableVariants.some((variant) => variant.stockQuantity > variant.stockReserved);
    const ruleNotices = productRuleNotices(rules, sellableVariants.map((variant) => variant.sku), product.id);

    return {
      id: product.id,
      ...(serviceSchedule ? { serviceSchedule } : {}),
      ...(ruleNotices.length > 0 ? { ruleNotices } : {}),
      name: product.name,
      description: product.description,
      type: product.type,
      // Public API amounts are expressed in reais; cents remain an internal persistence detail.
      price: firstVariant ? firstVariant.basePriceInCents / 100 : 0,
      currency: firstVariant?.currency ?? "BRL",
      image: images[0],
      images: [...new Set(images)],
      inStock: inStock && (!serviceSchedule || serviceSchedule.slots.some(slot => slot.selectable)),
      rating: product.averageRating,
      reviewCount: product.reviewCount,
      variants: sellableVariants.map((variant) => ({
        id: variant.id,
        value: Object.values(variant.attributes).filter(Boolean).join(" / ") || variant.sku,
      })),
    };
  }
}
