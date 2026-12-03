import { checkoutContractHash } from "../../domain/services/checkout-chat-baseline.js";
import type { ConversationReplyInput } from "../../domain/ports/conversation.port.js";
import type { SemanticReviewInput } from "@zyon/contracts";
import type { CheckoutReadCapabilities } from "../../domain/services/checkout-review-capabilities.js";
import { z } from "zod";
import { projectCheckoutReviewCart, projectCheckoutConditionsRead } from "../../domain/services/checkout-review-facts.js";

const product = z.object({ id: z.string().max(191).optional(), sku: z.string().max(191).optional(), name: z.string().max(1000), price: z.number().nonnegative(),
  currency: z.string().max(10).optional(), inStock: z.boolean().optional() });
const effectSchemas: Record<string, z.ZodType> = {
  search_catalog: z.union([z.array(product).max(64), z.object({ products: z.array(product).max(64) })]),
  check_shipping: z.object({ options: z.array(z.object({ carrier: z.string(), price: z.number().nonnegative(), days: z.number().int().nonnegative() })).max(32) }),
  check_inventory: z.object({ sku: z.string(), inStock: z.boolean(), qty: z.number().int().nonnegative() }),
  apply_discount: z.object({ approved: z.boolean(), discount_percent: z.number().min(0).max(100), reason: z.string().max(500).optional() }),
  get_buyer_history: z.object({ purchases: z.number().int().nonnegative(), lifetimeValue: z.number().nonnegative() }),
};
export function projectCheckoutToolEffect(name: string, result: unknown): { tool: string; result: unknown } | undefined {
  const wire = result as { ok?: boolean; data?: unknown } | null;
  if (wire?.ok !== true) return;
  const parsed = effectSchemas[name]?.safeParse(wire.data);
  return parsed?.success ? { tool: name, result: parsed.data } : undefined;
}

export function checkoutReviewInput(input: ConversationReplyInput, candidate: string, effects: unknown[] = [], capabilities?: CheckoutReadCapabilities): SemanticReviewInput {
  const merchantId = input.merchantId ?? "", sessionId = input.sessionId ?? "";
  const conditionsRead = projectCheckoutConditionsRead(input.merchantRules);
  const value = JSON.parse(JSON.stringify({ cart: projectCheckoutReviewCart(input.cart), authorizedOffer: input.authorizedOffer ?? { approved: false, type: "none" },
    shippingOptions: input.shippingOptions ?? [], stage: input.stage ?? null, merchantRules: input.merchantRules ?? [] }));
  return { schemaVersion: 1, scope: "checkout", kind: "reply", merchantId, sessionId,
    contextVersion: checkoutContractHash({ value, effects, capabilities, conditionsRead }), candidate, userRequest: input.userMessage,
    policy: { authority: "backend_only", amountUnit: "major_currency", offerIsApplied: false, assessBuyerObjection: true }, facts: [
      { id: "checkout-state", source: "authorized_checkout_state", merchantId, sessionId, entity: {}, value },
      ...(capabilities ? [{ id: "checkout-capabilities", source: "configured_backend_capabilities", merchantId, sessionId, entity: {}, value: capabilities }] : []),
      ...(conditionsRead ? [{ id: "checkout-conditions", source: "completed_backend_conditions_read", merchantId, sessionId, entity: {}, value: conditionsRead }] : []),
      ...effects.map((effect, index) => ({ id: `effect:${index}`, source: "completed_tool_effects", merchantId, sessionId, entity: {}, value: JSON.parse(JSON.stringify(effect)) })),
    ] };
}
