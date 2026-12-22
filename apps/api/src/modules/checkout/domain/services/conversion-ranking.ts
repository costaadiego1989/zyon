import type { ConversionAction, ConversionStrategy } from "@zyon/shared-types";
import { cents } from "./conversion-benefits.js";

/** Compare incremental reductions on the same quote and destination. */
export interface ConversionCandidate {
  action: ConversionAction;
  available: boolean;
  marginAllowed: boolean;
  eligible: boolean;
  declined: boolean;
  discountCents: number;
  shippingDiscountCents: number;
  totalCents: number;
  marginCents: number;
  relevance: number;
}

export function rankOffers(candidates: readonly ConversionCandidate[], strategy: ConversionStrategy): ConversionAction | undefined {
  const eligible = candidates.filter(c => c.available && c.marginAllowed && c.eligible && !c.declined)
    .map(c => ({
      ...c,
      savings: cents(cents(c.discountCents) + cents(c.shippingDiscountCents)),
      ticket: cents(c.totalCents),
    }));
  // Rank by position to avoid comparing relevance scores directly with money.
  const scores = eligible.map(c => ({
    action: c.action,
    score: strategy === "balanced"
      ? eligible.reduce((points, other) => points + Number(c.savings > other.savings)
          + Number(c.marginCents > other.marginCents) + Number(c.relevance > other.relevance), 0)
      : c[strategy],
  }));
  scores.sort((a,b) => b.score - a.score || a.action.offerId.localeCompare(b.action.offerId));
  return scores[0]?.action;
}