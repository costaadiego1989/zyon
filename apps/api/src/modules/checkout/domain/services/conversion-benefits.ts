import type { ConversionProgress, ConversionView } from "@zyon/shared-types";

type Threshold = Pick<ConversionProgress, "minimumCents" | "eligibleCents">;

/** Values come from the confirmed quote. Product discounts exclude shipping and future credits. */
export interface ConversionBenefits {
  discountCents?: number;
  shippingDiscountCents?: number;
  shipping?: Threshold & { destinationEligible: boolean; applied: boolean };
  cashback?: Threshold & { projectedCents: number };
}

export function cents(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError("invalid_conversion_amount");
  return value;
}

function progress({ minimumCents, eligibleCents }: Threshold, applied = false): ConversionProgress {
  const gapCents = Math.max(0, cents(minimumCents) - cents(eligibleCents));
  return { minimumCents, eligibleCents, gapCents, state: gapCents ? "pending" : applied ? "applied" : "eligible" };
}

export function projectBenefits(input: ConversionBenefits): Pick<ConversionView, "savingsCents" | "shipping" | "cashback"> {
  const { shipping, cashback } = input;
  const target = cashback && progress(cashback);
  return {
    savingsCents: cents(cents(input.discountCents ?? 0) + cents(input.shippingDiscountCents ?? 0)),
    ...(shipping?.destinationEligible && { shipping: progress(shipping, shipping.applied) }),
    ...(target && cashback && {
      cashback: { ...target, projectedCents: target.gapCents === 0 ? cents(cashback.projectedCents) : 0 },
    }),
  };
}