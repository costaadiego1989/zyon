import type { CrossSellPromotion } from "@prisma/client";
import type { SuggestedProduct } from "@zyon/shared-types";
import { prepareNormalCheckoutCrossSellPricing } from "../../../cross-sell/domain/services/normal-checkout-cross-sell-pricing.js";
import type { ConversionInput } from "./conversion-snapshot.service.js";

export function previewComplement(
  { cart, merchantId }: ConversionInput,
  item: SuggestedProduct,
  row: CrossSellPromotion,
  maxDiscountPercent: number
) {
  const trigger = row.trigger as {
    sku_in_cart?: string[];
    category_in_cart?: string[];
    cart_total_above?: number;
  };
  const lines = cart.items.map((i) => ({
    sku: i.sku,
    variantId: i.variantId,
    productId: i.product_id,
    quantity: i.quantity,
    categoryId: i.category,
    baseUnitPriceCents: Math.round(i.price * 100),
    kind: "canonical",
  }));
  const target = {
    sku: item.sku,
    variantId: item.variant_id,
    productId: item.product_id,
    quantity: 1,
    baseUnitPriceCents: Math.round(item.unit_price * 100),
  };
  const pricing = prepareNormalCheckoutCrossSellPricing({
    merchantId,
    now: new Date().toISOString(),
    policy: { merchantId, maxDiscountPercent },
    currentDiscountCents: Math.round((cart.currentDiscount ?? 0) * 100),
    lines,
    target: {
      ...target,
      promotion: {
        id: row.id,
        merchantId: row.merchantId,
        status: row.status,
        updatedAt: row.updatedAt.toISOString(),
        startsAt: row.startsAt.toISOString(),
        endsAt: row.endsAt?.toISOString() ?? null,
        recommendedSkus: row.recommendedSkus,
        discountPercent: row.discountPercent.toString(),
        maxDiscountPercent: row.maxDiscountPercent.toString(),
        trigger: {
          skuInCart: trigger.sku_in_cart,
          categoryInCart: trigger.category_in_cart,
          ...(trigger.cart_total_above !== undefined && {
            cartTotalAboveCents: Math.round(trigger.cart_total_above * 100),
          }),
        },
      },
    },
    catalogVariants: [...lines, target].map(({ variantId, productId, sku, baseUnitPriceCents }) => ({
      variantId,
      productId,
      sku,
      baseUnitPriceCents,
      merchantId,
      currency: "BRL",
      isActive: true,
      productActive: true,
      productDeletedAt: null,
    })),
  });
  return pricing.kind === "quote_candidate" ? pricing : undefined;
}
