import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { MetaAdsCampaign } from "@zyon/shared-types";
import { InMemoryDomainEventBus } from "../../../../shared/events/in-memory-domain-event-bus.js";
import { journeyDatabase } from "../../../checkout/__tests__/journey-database.js";
import { appendJourneyEvent } from "../../../checkout/application/services/journey-event-writer.js";
import { JourneyProjector } from "../../../checkout/infrastructure/jobs/journey-projector.js";
import type { MetaAccess, MetaAdIdentity } from "../../domain/types.js";
import { PrismaMetaAdsRepository } from "../../infrastructure/prisma-meta-ads.repository.js";
import { PrismaAttributionTouchRepository } from "../../infrastructure/prisma-attribution-touch.repository.js";
import { CheckoutPurchaseBridge } from "../../infrastructure/checkout-purchase.bridge.js";
import { AttributionService } from "../attribution.service.js";
import { JourneyAdVerifier } from "./verify-journey-ad.js";

const merchantId = "store-a", sessionId = "cart-a";
const start = Date.parse("2026-12-21T12:00:00Z");
const cart = {merchantId, sessionId, sessionKind:"cart", revision:0} as const;
const conversation = {...cart, sessionKind:"conversation", serverParent:cart} as const;
async function setup(t: TestContext) {
  const {prisma} = await journeyDatabase(t);
  const repo = new PrismaMetaAdsRepository(prisma);
  const state = {time:start, limited:false, accountId:"100", epoch:1};
  const clock = () => new Date(state.time);
  const access = async () => ({merchantId, accountId:"100", connectionEpoch:state.epoch} as MetaAccess);
  const provider = { readAdIdentities: async (_: MetaAccess, ids: string[]) => {
    const identities = new Map<string, MetaAdIdentity>();
    if (!state.limited) for (const adId of ids) identities.set(adId, {accountId:state.accountId,
      campaignId:"200", campaignName:"Summer", adSetId:"300", adSetName:"Set", adId, adName:adId === "500" ? "A" : "B"});
    return {identities, unavailable:state.limited};
  }};
  const verifier = new JourneyAdVerifier(prisma, repo, {access}, provider, clock);
  const attribution = new AttributionService(repo, {} as never, {access}, {} as never,
    Buffer.alloc(32,7).toString("base64"), clock, undefined, new PrismaAttributionTouchRepository(prisma, clock, true));
  const bus = new InMemoryDomainEventBus();
  const projector = new JourneyProjector(prisma, bus);
  projector.onModuleInit();
  const bridge = new CheckoutPurchaseBridge(repo, {} as never, attribution, bus, false, clock, undefined, prisma, verifier);
  bridge.onModuleInit();
  t.after(() => bridge.onModuleDestroy());
  const storefrontUrl = "https://store.example.test/store/loja?product=p1";
  await repo.mutate(merchantId, [], current => {
    current.connection.account = {id:"100",name:"Store"};
    current.connection.epoch = 1;
    current.connection.status = "connected";
    return {result:null};
  });
  const local = () => repo.mutate(merchantId, [], current => {
    current.campaigns.local = {id:"local", createdByAgent:true, managed:true, products:[{storefrontUrl}],
      draft:{name:"Local", destination:"store"}, remoteAccountId:"100", remoteCampaignId:"200",
      remoteAdSetId:"300", remoteAdIds:["500","501"]} as unknown as MetaAdsCampaign;
    return {result:null,records:[{key:"campaign-origin:local", kind:"audit", payload:{source:"agent", campaignId:"local"}, createdAt:clock().toISOString()}]};
  });
  const append = (sourceKey: string, ad?: string, store=false) => prisma.$transaction(tx => appendJourneyEvent(tx, {
    merchantId, sourceKey, occurredAt:clock(), session:store ? cart : conversation,
    channel:store ? "storefront" : "whatsapp", stage:ad ? "ad_referral" : "entry",
    whatsappSessionId:store ? undefined : "wa", referralAdId:ad,
  }));
  const dispatch = async () => bus.publish(await prisma.outboxMessage.findFirstOrThrow({where:{merchantId}}));
  const journey = () => prisma.salesJourney.findFirstOrThrow({where:{merchantId}});
  const referral = () => prisma.salesJourneyEvent.findFirstOrThrow({where:{stage:"ad_referral"}, orderBy:{sequence:"asc"}});
  return {prisma, state, repo, bridge, verifier, attribution, append, dispatch, journey, referral, local, storefrontUrl};
}

test("Zyon_ADS_03", async t => {
  const f = await setup(t);
  await f.append("wa-ad:first", "500");
  await f.dispatch();
  assert.equal(await f.prisma.salesJourney.count(),0);
  f.state.time += 120000;
  await f.append("intent");
  await f.dispatch();
  const j = await f.journey();
  assert.deepEqual([j.entryAdId,j.entryCampaignId,j.enteredAt.getTime()],["500","existing-200",start+120000]);
  assert.deepEqual((await f.referral()).adOrigin, {channel:"whatsapp", accountId:"100", campaignId:"existing-200",
    remoteCampaignId:"200", campaignName:"Summer", adSetId:"300", adSetName:"Set", adId:"500", adName:"A",
    observedAt:new Date(start).toISOString(), precision:"ad", entryReference:true, touchId:j.entryTouchId});
  assert.deepEqual((await f.repo.read(merchantId)).campaigns,{});
});

test("Zyon_ADS_05", async t => {
  const f = await setup(t);
  await f.local();
  await f.append("store",undefined,true);
  await f.attribution.captureStore(merchantId,{sessionId,consent:true,consentVersion:"v1",
    token:f.attribution.trackingToken(merchantId,"local"),entryReference:true});
  await f.dispatch();
  const j = await f.journey();
  assert.deepEqual([j.entryCampaignId,j.entryAdId],["local",null]);
  const row = await f.prisma.salesJourneyEvent.findFirstOrThrow({where:{stage:"store_referral"}});
  assert.equal((row.adOrigin as {precision:string}).precision,"campaign");
});

test("Zyon_ADS_06", async t => {
  const f = await setup(t);
  await f.local();
  await f.append("wa-ad:first","500");
  await f.append("intent");
  await f.dispatch();
  const original = (await f.journey()).entryTouchId;
  assert.ok(original);
  f.state.time += 5000;
  const link = await f.attribution.adDestination(merchantId,"local",f.storefrontUrl);
  await link.bind("501");
  const input = {sessionId,consent:true,consentVersion:"v2",token:new URL(link.url).searchParams.get("zyon_ad")!};
  await f.attribution.captureStore(merchantId,input);
  await f.bridge.referral({eventType:"whatsapp.ad_referral",eventId:"first",merchantId,payload:{adId:"500",sessionId:"checkout-a"}});
  await f.dispatch();
  const j = await f.journey();
  assert.deepEqual([j.entryCampaignId,j.entryAdId,j.entryTouchId],["local","500",original]);
  assert.equal((await f.repo.listRecords(merchantId,"attribution_touch")).length,1);
  const row = await f.prisma.salesJourneyEvent.findFirstOrThrow({where:{stage:"store_referral"}});
  assert.equal((row.adOrigin as {adId:string}).adId,"501");
});

test("Zyon_ADS_07", async t => {
  const f = await setup(t);
  await f.append("intent");
  await f.dispatch();
  assert.equal((await f.journey()).entryAdId,null);
  f.state.time++;
  await f.append("wa-ad:later","501");
  await f.dispatch();
  assert.equal((await f.referral()).adStatus,"verified");
  assert.equal((await f.journey()).entryAdId,null);
});

test("Zyon_SAFE_04", async t => {
  const f = await setup(t);
  await f.append("wa-ad:first","500");
  await f.append("intent");
  await f.dispatch();
  f.state.limited=true;
  f.state.time++;
  await f.append("wa-ad:second","501");
  await f.dispatch();
  const second = () => f.prisma.salesJourneyEvent.findFirstOrThrow({where:{referralAdId:"501"}});
  assert.equal((await second()).adStatus,"unavailable");
  assert.equal((await f.journey()).entryAdId,"500");
  f.state.limited=false;
  f.state.time += 120000;
  await f.verifier.verify(merchantId);
  assert.equal((await second()).adStatus,"verified");
  assert.equal((await second()).occurredAt.getTime(),start+1);
  assert.equal((await f.journey()).entryAdId,"500");
});

test("credential rotation discards stale reads", async t => {
  const f = await setup(t);
  f.state.epoch++;
  await f.append("wa-ad:x","500");
  await f.append("intent");
  await f.dispatch();
  assert.equal((await f.journey()).entryAdId,null);
  assert.equal((await f.referral()).adStatus,"rejected");
});

test("store click and durable notification roll back together", async t => {
  const f = await setup(t);
  await f.local();
  const input = {sessionId,consent:true,consentVersion:"v1",entryReference:true,
    token:f.attribution.trackingToken(merchantId,"local")};
  await f.prisma.$executeRawUnsafe("ALTER TABLE outbox_messages ADD CONSTRAINT test_outage CHECK (false)");
  await assert.rejects(f.attribution.captureStore(merchantId,input));
  assert.equal(await f.prisma.salesJourneyEvent.count(),0);
  assert.equal((await f.repo.listRecords(merchantId,"attribution_touch")).length,0);
  await f.prisma.$executeRawUnsafe("ALTER TABLE outbox_messages DROP CONSTRAINT test_outage");
  await f.attribution.captureStore(merchantId,input);
  await f.attribution.captureStore(merchantId,input);
  assert.equal(await f.prisma.salesJourneyEvent.count(),1);
  assert.equal((await f.repo.listRecords(merchantId,"attribution_touch")).length,1);
});

test("a foreign account leaves no credit and records only an aggregate reason", async t => {
  const f = await setup(t);
  f.state.accountId="999";
  await f.append("wa-ad:x","500");
  await f.append("intent");
  await f.dispatch();
  await f.dispatch();
  assert.equal((await f.journey()).entryAdId,null);
  assert.equal((await f.referral()).adStatus,"rejected");
  const rejection = await f.prisma.salesJourneyRejection.findFirstOrThrow();
  assert.deepEqual([rejection.channel,rejection.reason,Number(rejection.count)],["whatsapp","unverified_account",1]);
});
