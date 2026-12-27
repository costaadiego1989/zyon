import { z } from "zod";
import type { MarketingConversation } from "./marketing.js";

export type HandoffCart = {
  source: "whatsapp" | "site";
  stage: "cart" | "checkout" | "pending_payment" | "changed";
  updatedAt: string;
  expiresAt: string;
  totalCents: number;
  items: { name: string; variant: string; quantity: number }[];
};

const label = z.string().trim().min(1).max(200);
const cents = z.number().int().safe().nonnegative();
const cart = z.object({
  items: z.array(z.object({
    name: label, sku: z.string().trim().max(160).optional(), variantId: label,
    quantity: z.number().int().positive().safe(), unitPriceCents: cents,
    selectedOptions: z.array(z.object({ itemName: label })).max(30).optional(),
  })).min(1).max(200),
  total: cents, discount: cents, updatedAt: z.date(), expiresAt: z.date(),
});

export function canReadCart(c: MarketingConversation, actor?: string) {
  if (!actor || c.mode !== "human" || c.assignedUserId !== actor || !c.externalId) return false;
  return c.channel === "site" ? Number.isSafeInteger(c.siteCartUntil)
    : c.channel === "whatsapp" && !!c.deviceId?.startsWith("META_CLOUD:") && !!c.contactId;
}

// Only a projection of the last persisted cart. No offer, checkout or write authority.
export function handoffCart(row: unknown, now: Date, source: HandoffCart["source"] = "whatsapp",
  stage: HandoffCart["stage"] = "cart", accessUntil?: number): HandoffCart | null {
  const parsed = cart.safeParse(row);
  if (!parsed.success) return null;
  const { items, total, discount, updatedAt, expiresAt } = parsed.data;
  const sum = items.reduce((value, item) => value + item.unitPriceCents * item.quantity, 0);
  const until = Math.min(expiresAt.getTime(), accessUntil ?? expiresAt.getTime());
  if (!Number.isFinite(until) || until <= now.getTime() || updatedAt > now || discount > total || sum !== total) return null;
  return {
    source, stage,
    updatedAt: updatedAt.toISOString(),
    expiresAt: new Date(until).toISOString(),
    totalCents: total - discount,
    items: items.map(({ name, sku, variantId, selectedOptions, quantity }) => ({
      name, quantity, variant: [sku || variantId, ...(selectedOptions ?? []).map(option => option.itemName)].join(" · "),
    })),
  };
}
