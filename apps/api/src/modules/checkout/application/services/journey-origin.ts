import type { Prisma, SalesJourneyEvent } from "@prisma/client";

export type JourneyOrigin = {
  channel: "storefront" | "whatsapp";
  touchId: string;
  observedAt: string;
  entryReference: boolean;
  precision: "campaign" | "ad";
  accountId: string;
  campaignId: string;
  remoteCampaignId: string;
  campaignName: string | null;
  adSetId: string | null;
  adSetName: string | null;
  adId: string | null;
  adName: string | null;
};

export function verifiedOrigin(row: SalesJourneyEvent): JourneyOrigin | null {
  if (row.adStatus !== "verified" || !row.adOrigin) return null;
  const origin = row.adOrigin as JourneyOrigin;
  return origin.channel === row.channel && origin.campaignId && origin.touchId
    && origin.observedAt === row.occurredAt.toISOString() ? origin : null;
}

// A referral may be verified before intent, or after the entry is projected.
// Revisit only the session which actually started the canonical journey.
export async function refreshEntryAds(tx: Prisma.TransactionClient, merchantId: string, changed: SalesJourneyEvent[]) {
  const sessions = changed.filter(row => row.stage === "entry" || row.stage === "store_referral" || row.stage === "ad_referral")
    .map(({sessionKind,sessionId,revision}) => ({sessionKind,sessionId,revision}));
  if (!sessions.length) return;
  const journeys = await tx.salesJourney.findMany({where:{merchantId,bindings:{some:{OR:sessions}}}});
  if (!journeys.length) return;
  const events = await tx.salesJourneyEvent.findMany({
    where:{merchantId,OR:sessions,stage:{in:["entry","ad_referral","store_referral"]}},
    orderBy:[{occurredAt:"asc"},{sequence:"asc"}],
  });
  for (const journey of journeys) {
    const entry = events.find(row => row.sequence === journey.entrySequence && row.stage === "entry");
    if (!entry) continue;
    const referral = events.find(row => row.channel === entry.channel && row.sessionId === entry.sessionId
      && row.sessionKind === entry.sessionKind && row.revision === entry.revision
      && (row.stage === "store_referral" && verifiedOrigin(row)?.entryReference
        || row.stage === "ad_referral" && (row.occurredAt < entry.occurredAt
          || row.occurredAt.getTime() === entry.occurredAt.getTime() && row.sequence < entry.sequence)));
    const origin = referral && verifiedOrigin(referral);
    if (!origin || origin.touchId === journey.entryTouchId) continue;
    await tx.salesJourney.update({where:{merchantId_id:{merchantId,id:journey.id}},data:{
      entryCampaignId:origin.campaignId,entryTouchId:origin.touchId,entryAdId:origin.adId,
    }});
  }
}
