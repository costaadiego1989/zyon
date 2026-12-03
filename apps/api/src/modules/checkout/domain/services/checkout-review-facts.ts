import { z } from "zod";

const publicCartSchema = z.object({
  currency: z.string().min(1).max(10).optional(), total: z.number().nonnegative().optional(),
  currentDiscount: z.number().nonnegative().optional(),
  items: z.array(z.object({
    id: z.string().max(191).optional(), sku: z.string().max(191).optional(),
    productId: z.string().max(191).optional(), variantId: z.string().max(191).optional(),
    name: z.string().max(1000).optional(), price: z.number().nonnegative().optional(),
    unit_price: z.number().nonnegative().optional(), quantity: z.number().int().min(1).max(9999).optional(),
  })).max(64).optional(),
});

/** Public checkout facts only. Repository costs and incidental private fields
 * do not become provider context just because they were on the cart object. */
export function projectCheckoutReviewCart(cart: unknown) {
  const parsed = publicCartSchema.safeParse(cart);
  return parsed.success ? parsed.data : null;
}

const loadedConditionsSchema = z.array(z.string().trim().min(1).max(2000)).min(1).max(64);

/** A completed read of already loaded backend conditions is distinct from
 * executing a commercial action. Missing conditions never become a capability. */
export function projectCheckoutConditionsRead(merchantRules: unknown) {
  const parsed = loadedConditionsSchema.safeParse(merchantRules);
  if (!parsed.success) return undefined;
  return { readStatus: "completed" as const, consultationAvailable: true, conditions: parsed.data,
    grantsActions: false, confirmsBenefit: false, confirmsPayment: false };
}
