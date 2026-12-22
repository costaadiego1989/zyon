import type { PrismaClient, SalesJourneyEvent } from "@prisma/client";
import { lockJourneyScope } from "../../../../shared/persistence/journey-event.js";
import { rejectJourneyOrigin } from "../../../checkout/application/services/journey-event-writer.js";
import { refreshEntryAds, type JourneyOrigin } from "../../../checkout/application/services/journey-origin.js";
import { MetaAdsError, type MetaAdsProviderPort, type MetaAdsRepository, type MetaAccess, type Clock, type MetaAdsStoreState } from "../../domain/types.js";
import type { ConnectionService } from "../connection.service.js";

export class JourneyAdVerifier {
  constructor(private readonly db: PrismaClient, private readonly repo: MetaAdsRepository,
    private readonly connection: Pick<ConnectionService,"access">,
    private readonly provider: Pick<MetaAdsProviderPort,"readAdIdentities">, private readonly clock: Clock) {}

  async verify(merchantId: string) {
    const events = await this.db.salesJourneyEvent.findMany({
      where:{merchantId,stage:"ad_referral",channel:"whatsapp",sessionKind:"conversation",whatsappSessionId:{not:null},
        referralAdId:{not:null},OR:[{adStatus:null},{adStatus:"unavailable",adRetryAt:{lte:this.clock()}}]},
      orderBy:{sequence:"asc"}, take:50,
    });
    if (!events.length) return;
    let access: MetaAccess | undefined;
    let result: Awaited<ReturnType<NonNullable<MetaAdsProviderPort["readAdIdentities"]>>> | undefined;
    let unavailable = false;
    try {
      const initial = await this.repo.read(merchantId);
      if (!initial.connection.account) throw new MetaAdsError("meta_account_required",409);
      access = await this.connection.access(merchantId);
      if (access.merchantId === merchantId && access.accountId && this.provider.readAdIdentities) {
        result = await this.provider.readAdIdentities(access, [...new Set(events.map(row => row.referralAdId!))]);
        unavailable = result.unavailable;
      }
    } catch (error) {
      unavailable = !(error instanceof MetaAdsError && error.status < 500 && error.status !== 429);
    }

    // No provider calls while holding the transaction. Fence credential rotation
    // and deletion, and only advance facts that still have the observed status.
    await this.db.$transaction(async tx => {
      const [row] = await tx.$queryRaw<Array<{state:MetaAdsStoreState}>>`
        SELECT state FROM meta_ads_agent_stores WHERE merchant_id=${merchantId} FOR SHARE`;
      await lockJourneyScope(tx, merchantId, "exclusive");
      const state = row?.state;
      const current = state?.connection;
      const authorized = access && current && access.merchantId === merchantId && current.account?.id === access.accountId
        && current.epoch === access.connectionEpoch && ["connected","limited"].includes(current.status);
      const changed: SalesJourneyEvent[] = [];
      for (const event of events) {
        const remote = result?.identities.get(event.referralAdId!);
        let origin: JourneyOrigin | undefined;
        if (authorized && remote && remote.adId === event.referralAdId && remote.accountId === access?.accountId) {
          const local = Object.values(state.campaigns).find(campaign => campaign.remoteAccountId === remote.accountId
            && campaign.remoteCampaignId === remote.campaignId);
          origin = {channel:"whatsapp", touchId:event.eventId, observedAt:event.occurredAt.toISOString(), entryReference:true,
            precision:"ad", accountId:remote.accountId, campaignId:local?.id ?? "existing-"+remote.campaignId,
            remoteCampaignId:remote.campaignId, campaignName:remote.campaignName ?? local?.draft.name ?? null,
            adSetId:remote.adSetId, adSetName:remote.adSetName, adId:remote.adId, adName:remote.adName};
        }
        const status = origin ? "verified" : unavailable ? "unavailable" : "rejected";
        const updated = await tx.salesJourneyEvent.updateMany({
          where:{merchantId,eventId:event.eventId,adStatus:event.adStatus,adRetryAt:event.adRetryAt},
          data:{adStatus:status,adOrigin:origin,adRetryAt:status === "unavailable" ? new Date(this.clock().getTime()+60000) : null},
        });
        if (!updated.count) continue;
        if (status === "rejected") await rejectJourneyOrigin(tx,merchantId,"whatsapp","unverified_account");
        if (origin) changed.push(event);
      }
      await refreshEntryAds(tx,merchantId,changed);
    }, {timeout:20000});
  }
}
