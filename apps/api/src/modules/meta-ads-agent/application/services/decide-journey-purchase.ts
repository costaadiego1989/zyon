import type { Prisma } from "@prisma/client";
import { lockJourneyScope } from "../../../../shared/persistence/journey-event.js";
import { appendJourneyEvent } from "../../../checkout/application/services/journey-event-writer.js";
import { projectJourneyBatch } from "../../../checkout/application/services/project-journey-batch.js";
import { verifiedOrigin } from "../../../checkout/application/services/journey-origin.js";
import type { JourneyBinding } from "../../../checkout/domain/services/journey-link.js";
import { resolveLastClick } from "../../domain/last-click-attribution.js";
import type { JourneyPurchaseDecision, PaidOrderFact } from "../../domain/types.js";

const empty = {touchId:null, campaignId:null, observedAt:null, source:null};

// Called under the merchant's canonical purchase lock. No provider I/O here.
export async function decideJourneyPurchase(
  tx: Prisma.TransactionClient, session: JourneyBinding, fact: PaidOrderFact, now: string,
): Promise<JourneyPurchaseDecision | undefined> {
  const {merchantId, orderId, sessionId} = fact;
  const paidAt = new Date(fact.paidAt);
  const where = {merchantId_orderId:{merchantId,orderId}};
  await lockJourneyScope(tx,merchantId,"exclusive");

  // A browser can confirm payment before delivery of order.completed. Keep old
  // sessions without durable commercial evidence on their original contract.
  const parent = session.serverParent;
  const known = await tx.salesJourneyEvent.findFirst({where:{merchantId, OR:[
    {sessionKind:"checkout",sessionId,revision:session.revision},
    ...(parent ? [
      {sessionKind:parent.sessionKind,sessionId:parent.sessionId,revision:parent.revision},
      {parentKind:parent.sessionKind,parentSessionId:parent.sessionId,parentRevision:parent.revision},
    ] : []),
  ]},select:{eventId:true}});
  if (!known) return;
  await appendJourneyEvent(tx,{merchantId,orderId,session,stage:"payment_confirmed",channel:null,
    sourceKey:"paid:"+orderId,occurredAt:paidAt});
  if (!await projectJourneyBatch(tx,merchantId)) return {...empty,pending:"pending"};

  const purchase = await tx.salesJourneyPurchase.findUnique({where,include:{journey:{include:{bindings:true}}}});
  if (!purchase) return empty;
  const {journey} = purchase;
  const sessions = journey.bindings.map(({sessionKind,sessionId,revision}) => ({sessionKind,sessionId,revision}));
  if (!sessions.some(row => row.sessionKind === "checkout" && row.sessionId === sessionId && row.revision === session.revision)) return empty;
  const rows = await tx.salesJourneyEvent.findMany({
    where:{merchantId,OR:sessions,stage:{in:["ad_referral","store_referral"]},occurredAt:{lte:paidAt}},
    orderBy:[{occurredAt:"asc"},{sequence:"asc"}],
  });
  const pending = rows.find(row => row.stage === "ad_referral" && (!row.adStatus || row.adStatus === "unavailable")
    && (row.occurredAt.getTime() >= paidAt.getTime()-168*3600000 || row.occurredAt <= journey.enteredAt));
  if (pending) return {...empty,pending:pending.adStatus === "unavailable" ? "unavailable" : "pending"};

  const touches = rows.flatMap(row => {
    const origin = verifiedOrigin(row);
    return origin ? [{origin,merchantId:row.merchantId,sessionId:row.sessionId,campaignId:origin.campaignId,
      observationSequence:row.sequence,observedAt:origin.observedAt}] : [];
  });
  const entry = touches.find(t => t.origin.touchId === journey.entryTouchId)?.origin;
  const credit = resolveLastClick({merchantId,sessionIds:sessions.map(row => row.sessionId),paidAt:fact.paidAt,touches})?.origin;
  await tx.salesJourneyPurchase.update({where,data:{
    entryOrigin:entry, creditedOrigin:credit, creditedCampaignId:credit?.campaignId ?? null, creditedAdId:credit?.adId ?? null,
    attributionRule:"last_click_7d_v2", frozenAt:new Date(now),
  }});
  return credit ? {touchId:credit.touchId,campaignId:credit.campaignId,observedAt:credit.observedAt,
    source:credit.channel === "storefront" ? "store" : "whatsapp"} : empty;
}
