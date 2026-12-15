import {
  requireIdentifier,
  requireEntitlement,
  stableDigest,
} from "../domain/offer.js";
import {
  MetaAdsError,
  type MetaAdsStoreState,
  type MetaAdsRepository,
  type CommerceContextPort,
  type Clock,
} from "../domain/types.js";
import {
  reserveCredits,
  settleCredits,
  creditWallet,
} from "./credits.service.js";

export function requireApprovedImages(
  state: MetaAdsStoreState,
  media: unknown
) {
  if (
    Array.isArray(media) &&
    media.some(
      (item) =>
        item && Object.hasOwn(state.credits.pendingApprovals ?? {}, item.id)
    )
  )
    throw new MetaAdsError("media_approval_required", 409);
}

export async function approveImage(
  repo: MetaAdsRepository,
  commerce: Pick<CommerceContextPort, "getPlan">,
  clock: Clock,
  merchantId: string,
  actorId: string,
  mediaId: string
) {
  requireIdentifier(mediaId);
  requireIdentifier(actorId);
  const plan = await commerce.getPlan(merchantId);
  const key = "media-approval:" + stableDigest(mediaId);
  return repo.mutate(merchantId, [key], (state, records) => {
    const now = clock();
    requireEntitlement(plan, state, now);
    const media = Object.hasOwn(state.media, mediaId)
      ? state.media[mediaId]
      : null;
    if (!media) throw new MetaAdsError("media_not_found", 404);
    const pending = state.credits.pendingApprovals;
    if (!pending || !Object.hasOwn(pending, mediaId))
      return { result: creditWallet(state, now) };
    if (records.has(key))
      throw new MetaAdsError("credit_reservation_conflict", 409);
    const reservation = "approval-" + stableDigest(mediaId);
    reserveCredits(state, reservation, 0.75, now);
    settleCredits(state, reservation, 0.75);
    delete pending[mediaId];
    return {
      result: creditWallet(state, now),
      records: [
        {
          key,
          kind: "audit",
          createdAt: now.toISOString(),
          payload: {
            actorId,
            mediaId,
            campaignId: media.campaignId,
            quarters: 3,
          },
        },
      ],
    };
  });
}
