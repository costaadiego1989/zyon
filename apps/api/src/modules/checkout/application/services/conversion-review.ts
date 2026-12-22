import type { ConversionView } from "@zyon/shared-types";
import type { ConversionReview } from "./conversion-snapshot.service.js";

export function conversionReview(merchantId: string, productIds: string[], reviews: ConversionReview[]): ConversionView["review"] {
  for (const row of reviews) {
    if (row.merchantId !== merchantId || !productIds.includes(row.productId)) continue;
    if (!row.approved || !row.verified || !row.orderId) continue;
    if (row.moderationStatus !== null && row.moderationStatus !== "approved") continue;
    const text = row.body?.trim() || row.text?.trim();
    if (text) return { productId: row.productId, text };
  }
  return undefined;
}