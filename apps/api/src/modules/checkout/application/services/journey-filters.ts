import { BadRequestException, ForbiddenException } from "@nestjs/common";
import type { Prisma } from "@prisma/client";

export interface JourneyOriginFilters {
  channel?: "all" | "storefront" | "whatsapp";
  campaignId?: string;
  adId?: string;
}

export async function journeyWhere(
  tx: Prisma.TransactionClient, merchantId: string, filters: JourneyOriginFilters, media: boolean,
): Promise<Prisma.SalesJourneyWhereInput> {
  const { channel = "all", campaignId, adId } = filters;
  if (!merchantId.trim() || !["all", "storefront", "whatsapp"].includes(channel)) {
    throw new BadRequestException("journey_scope");
  }
  if (campaignId !== undefined || adId !== undefined) {
    if (!media) throw new ForbiddenException("journey_media");
    if (!campaignId || !/^[A-Za-z0-9_.:-]{1,160}$/.test(campaignId)
      || (adId !== undefined && !/^[A-Za-z0-9_.:-]{1,160}$/.test(adId))) {
      throw new BadRequestException("journey_origin");
    }
    const known = await tx.salesJourney.findFirst({
      where: { merchantId, entryCampaignId: campaignId, entryAdId: adId }, select: { id: true },
    });
    if (!known) throw new BadRequestException("journey_origin");
  }
  return { merchantId, entryChannel: channel === "all" ? undefined : channel, entryCampaignId: campaignId, entryAdId: adId };
}

// The projector sets these columns only from verified entry evidence. Later
// purchases and clicks must never introduce choices into the acquisition filter.
export function journeyOrigins(tx: Prisma.TransactionClient, merchantId: string) {
  return tx.$queryRaw<Array<{ campaignId: string; adId: string | null; campaignName: string | null; adName: string | null }>>`
    WITH origins AS (
      SELECT DISTINCT ON (entry_campaign_id, entry_ad_id) entry_campaign_id, entry_ad_id, entry_touch_id
      FROM sales_journeys WHERE merchant_id = ${merchantId} AND entry_campaign_id IS NOT NULL
      ORDER BY entry_campaign_id, entry_ad_id, entered_at DESC, entry_sequence DESC
    )
    SELECT o.entry_campaign_id AS "campaignId", o.entry_ad_id AS "adId",
      max(e.ad_origin->>'campaignName') AS "campaignName", max(e.ad_origin->>'adName') AS "adName"
    FROM origins o LEFT JOIN sales_journey_events e ON e.merchant_id = ${merchantId} AND e.ad_status = 'verified'
      AND e.ad_origin->>'touchId' = o.entry_touch_id AND e.ad_origin->>'campaignId' = o.entry_campaign_id
      AND e.ad_origin->>'adId' IS NOT DISTINCT FROM o.entry_ad_id
    GROUP BY o.entry_campaign_id, o.entry_ad_id ORDER BY o.entry_campaign_id, o.entry_ad_id
  `;
}
