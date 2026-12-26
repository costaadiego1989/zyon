import type { PaymentIntentSnapshot } from "./payment-intent.entity.js";

/** Only an explicit terminal outcome allows a new Pix. Never infer it from a clock. */
export function pixRecovery(snap: PaymentIntentSnapshot) {
  if (snap.method !== "pix" || !snap.providerPaymentId || (snap.approvedAmountCents ?? 0) !== 0 ||
      snap.creation?.input.marketplaceFunding !== undefined || snap.creation?.input.marketplacePublicAdmission !== undefined) return undefined;
  if (snap.status === "cancelled") return "cancelled";
  if (snap.status !== "failed") return undefined;
  const last = snap.statusHistory.at(-1);
  if (last?.status !== "failed") return undefined;
  switch (last.reason) {
    case "provider_expired": return "expired";
    case "provider_cancelled": return "cancelled";
    case "provider_rejected": return "rejected";
    default: return undefined;
  }
}
