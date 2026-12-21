import {MetaAdsError, type AttributionTouch} from "./types.js";

type Candidate = Pick<AttributionTouch, "merchantId" | "sessionId" | "campaignId" | "observedAt"> & {
  observationSequence: number | bigint;
};
interface Input<T> { merchantId: string; sessionIds: string[]; paidAt: string; touches: T[] }

/** Identity validation happens at ingress. Compare BIGSERIAL values without rounding. */
export function resolveLastClick<T extends Candidate>(input: Input<T>): T | null {
  const end = Date.parse(input.paidAt), start = end - 168 * 3600000;
  if (!Number.isFinite(end)) throw new MetaAdsError("attribution_payment_invalid");
  const sessions = new Set(input.sessionIds);
  let latest: T | null = null;
  for (const touch of input.touches) {
    const at = Date.parse(touch.observedAt);
    const sequence = touch.observationSequence;
    if (touch.merchantId !== input.merchantId || !sessions.has(touch.sessionId) || !touch.campaignId
      || !Number.isFinite(at) || at < start || at > end || sequence < 1
      || (typeof sequence !== "bigint" && !Number.isSafeInteger(sequence))) continue;
    if (!latest || at > Date.parse(latest.observedAt)
      || (at === Date.parse(latest.observedAt) && sequence > latest.observationSequence)) latest = touch;
  }
  return latest;
}
