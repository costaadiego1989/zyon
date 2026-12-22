import { BadRequestException } from "@nestjs/common";
import type { PrismaClient } from "@prisma/client";
import type { Cart, ConversionPreviewRequest, ConversionPreviewResult } from "@zyon/shared-types";
import type { CheckoutConversionService } from "./checkout-conversion.service.js";

export class ConversionPreviewService {
  constructor(
    private readonly db: Pick<PrismaClient, "productVariant">,
    private readonly evaluator: Pick<CheckoutConversionService, "evaluate">
  ) {}
  async simulate(merchantId: string, request: ConversionPreviewRequest): Promise<ConversionPreviewResult> {
    const { quantity, channel, policy, variantId, acceptedOffer } = request;
    const variants = await this.db.productVariant.findMany({
      where: {
        isActive: true,
        product: { merchantId, isActive: true, deletedAt: null },
        price: { currency: "BRL", basePriceInCents: { gt: 0 } },
      },
      orderBy: [{ product: { name: "asc" } }, { id: "asc" }],
      select: {
        id: true,
        sku: true,
        productId: true,
        media: {
          where: { type: "IMAGE" },
          orderBy: [{ order: "asc" }, { id: "asc" }],
          select: { url: true },
          take: 1,
        },
        product: { select: { name: true, type: true, categoryId: true } },
        price: { select: { basePriceInCents: true, costInCents: true } },
        stock: { select: { quantity: true, reserved: true } },
      },
    });
    const products = variants
      .map((v) => ({
        variantId: v.id,
        name: v.product.name,
        sku: v.sku,
        available: ["digital", "service"].includes(v.product.type)
          ? 99
          : Math.min(
              99,
              v.stock.reduce((n, b) => n + b.quantity - b.reserved, 0)
            ),
      }))
      .filter((v) => v.available > 0);
    const cart: Cart = { items: [], total: 0, currency: "BRL" };
    const result: ConversionPreviewResult = { products, items: [], totalCents: 0 };
    function add(id: string, count: number, offerPrice?: number) {
      const product = products.find((p) => p.variantId === id);
      const v = variants.find((v) => v.id === id);
      if (!v?.price || !product || product.available < count || !Number.isSafeInteger(count) || count < 1)
        throw new BadRequestException("preview_unavailable");
      const priceCents = offerPrice ?? v.price.basePriceInCents;
      const imageUrl = v.media[0]?.url.trim();
      result.items.push({
        variantId: id, name: product.name, quantity: count, priceCents,
        ...(imageUrl && { imageUrl }),
      });
      result.totalCents += priceCents * count;
      cart.total = result.totalCents / 100;
      cart.items.push({
        sku: v.sku,
        variantId: id,
        product_id: v.productId,
        category: v.product.categoryId ?? undefined,
        name: product.name,
        quantity: count,
        price: priceCents / 100,
        originalPrice: v.price.basePriceInCents / 100,
        ...(v.price.costInCents != null && { cost: v.price.costInCents / 100 }),
      });
    }
    if (!variantId && !products.length) return result;
    add(variantId ?? products[0].variantId, quantity);
    const evaluate = () =>
      this.evaluator.evaluate(
        { merchantId, channel, cart, preview: true, sessionId: "preview", revision: "0" },
        policy
      );
    result.view = await evaluate();
    if (acceptedOffer) {
      const action = result.view?.action;
      if (!action || action.offerId !== acceptedOffer) throw new BadRequestException("preview_stale");
      if (action.kind === "complement" && action.variantId) add(action.variantId, 1, action.priceCents);
      else if (action.kind === "coupon" && action.discountCents) {
        cart.currentDiscount = action.discountCents / 100;
        result.totalCents -= action.discountCents;
      } else throw new BadRequestException("preview_stale");
      result.view = await evaluate();
      if (result.view) delete result.view.action;
    }
    return result;
  }
}
