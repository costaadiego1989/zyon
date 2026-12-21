import { test } from "node:test";
import assert from "node:assert/strict";
import type { MetaAdsCampaign, MetaAdsMedia } from "@zyon/shared-types";
import { applicationFixture } from "./__tests__/fixture.js";
import { AttributionService } from "./attribution.service.js";
import { MetaMcpAdapter } from "../infrastructure/meta-mcp.adapter.js";
import { PrismaAttributionTouchRepository } from "../infrastructure/prisma-attribution-touch.repository.js";

const merchant = "store-a";
const canonical = "https://store.example.test/store/loja?show=content&product=p1";
const input = { sessionId: "cart", consent: true, consentVersion: "v2" };

async function fixture() {
  const f = await applicationFixture();
  const campaign = { id: "campaign-a", draft: { name: "Summer", destination: "store", country: "BR",
    budget: {currency: "BRL", amountCents: 1000, cadence: "daily"} }, managed: true, createdByAgent: true,
    remoteAccountId: "100", remoteCampaignId: "200", remoteAdSetId: "300", remoteAdIds: ["500", "501"],
    products: [{ variantId: "v1", storefrontUrl: canonical }] } as unknown as MetaAdsCampaign;
  await f.repo.mutate(merchant, [], state => {
    state.connection.status = "connected";
    state.connection.account = { id: "100", name: "Account" };
    state.campaigns[campaign.id] = campaign;
    return {result: null, records: [{ key: "campaign-origin:campaign-a", kind: "audit",
      payload: {campaignId: campaign.id, source: "agent"}, createdAt: f.clock().toISOString() }]};
  });
  const service = new AttributionService(f.repo, f.commerce, {} as never, {} as never, Buffer.alloc(32, 7).toString("base64"),
    f.clock, undefined, new PrismaAttributionTouchRepository(f.prisma, f.clock));
  return { ...f, campaign, service };
}

test("a prepared creative binds its opaque destination to the actual ad returned by Meta", async t => {
  const f = await fixture();
  t.after(f.close);
  let link = "";
  const replies: Record<string, unknown> = {
    ads_get_ad_accounts: { ad_accounts: [{ad_account_id: "100", is_queryable: true, is_ads_mcp_enabled: true, currency: "BRL"}] },
    ads_get_ad_account_pages: {pages: [{page_id: "110"}]}, ads_get_datasets: {datasets: [{dataset_id: "120", is_active: true}]},
    ads_create_campaign: {campaign_id: "200", status: "PAUSED", valid_optimization_goals: ["OFFSITE_CONVERSIONS"]},
    ads_create_ad_set: {ad_set_id: "300", status: "PAUSED"}, ads_create_creative: {creative_id: "400"},
    ads_create_ad: {ad_id: "501", status: "PAUSED"}, ads_get_ad_entities: {ad_entities: []}, ads_get_field_context: {},
  };
  const fetchStub: typeof fetch = async (_, init) => {
    const {id, method, params} = JSON.parse(String(init?.body));
    if (method === "notifications/initialized") return new Response(null, {status: 202});
    if (params.name === "ads_create_creative") link = params.arguments.link_url;
    const result = method === "initialize" ? {protocolVersion: "2025-03-26"}
      : method === "tools/list" ? {tools: Object.keys(replies).map(name => ({name}))}
      : {structuredContent: params.name === "ads_get_field_context" ? {unknown_fields: [],
        fields: params.arguments.field_names.map((name: string) => ({name}))} : replies[params.name]};
    return Response.json({id, result});
  };
  const adapter = new MetaMcpAdapter({META_ADS_AGENT_REMOTE_WRITES_ENABLED: "true"}, fetchStub, f.service.adDestination.bind(f.service));
  const result = await adapter.prepare({merchantId: merchant, accessToken: "test", clientConversationId: "12345678901234567890",
    accountId: "100", connectionEpoch: 1, pageId: "110", datasetId: "120", whatsappId: null, catalogId: null},
    f.campaign, [{campaignId: f.campaign.id, variantId: "v1", url: "https://store.example.test/p.jpg"} as MetaAdsMedia], async () => {});
  assert.equal(result.status, "remote_paused");
  const url = new URL(link);
  const token = url.searchParams.get("zyon_ad")!;
  url.searchParams.delete("zyon_ad");
  assert.equal(url.href, canonical);
  assert.match(token, /^v2[.][a-z0-9-]{36}$/);
  const receipt = await f.service.captureStore(merchant, {...input, token});
  assert.equal(receipt.campaignId, f.campaign.id);
  assert.deepEqual(receipt.adReference, {accountId: "100", remoteCampaignId: "200", adSetId: "300", adId: "501"});
  for (const invalid of ["501", "Summer", token+"0", token+".", "v2.fake"]) {
    await assert.rejects(f.service.captureStore(merchant, {...input, token: invalid}));
  }
  await assert.rejects(f.service.captureStore("store-b", {...input, token}));
});

test("unconfirmed ad, mismatched account and foreign destination fail closed, legacy identifies only campaign", async t => {
  const f = await fixture();
  t.after(f.close);
  const old = f.service.trackingToken(merchant, f.campaign.id);
  const legacy = await f.service.captureStore(merchant, {...input, token: old});
  assert.equal(legacy.campaignId, f.campaign.id);
  assert.equal(legacy.adReference, undefined);
  await assert.rejects(f.service.adDestination(merchant, f.campaign.id, "https://elsewhere.test/"));
  const ref = await f.service.adDestination(merchant, f.campaign.id, canonical);
  const token = new URL(ref.url).searchParams.get("zyon_ad")!;
  await assert.rejects(ref.bind("999"));
  await assert.rejects(f.service.captureStore(merchant, {...input, token}));
  await ref.bind("500");
  await f.repo.mutate(merchant, [], state => { state.connection.account!.id = "800"; return {result: null}; });
  await assert.rejects(f.service.captureStore(merchant, {...input, token}));
});

import { JourneyRetention } from "../../checkout/infrastructure/jobs/journey-retention.js";
import { CampaignSalesQueryService } from "./campaign-sales-query.service.js";
import { JourneyProjector } from "../../checkout/infrastructure/jobs/journey-projector.js";
import { InMemoryDomainEventBus } from "../../../shared/events/in-memory-domain-event-bus.js";
import { journeyDatabase } from "../../checkout/__tests__/journey-database.js";
import { appendJourneyEvent } from "../../checkout/application/services/journey-event-writer.js";
import { PrismaMetaAdsRepository } from "../infrastructure/prisma-meta-ads.repository.js";
import { JourneyAdVerifier } from "./services/verify-journey-ad.js";
import { CheckoutPurchaseBridge } from "../infrastructure/checkout-purchase.bridge.js";
import type { MetaAccess, PaidOrderFact } from "../domain/types.js";

const started = Date.parse("2026-12-21T12:00:00Z");

async function sale(t: import("node:test").TestContext, external = false) {
  const { prisma, sql } = await journeyDatabase(t);
  const repo = new PrismaMetaAdsRepository(prisma);
  const state = {time: started, limited:false, paid:true, refunded:0, sent:0};
  const clock = () => new Date(state.time);
  const fact = (): PaidOrderFact => ({merchantId:merchant, sessionId:"checkout", orderId:"order", paid:state.paid,
    paidAt:new Date(started + 120000).toISOString(), currency:"BRL", paidCents:12000, refundedCents:state.refunded,
    costCents:null,costCoverage:"unavailable"});
  const commerce = {paidOrder:async () => fact(),paidOrders:async () => [fact()],
    getProfile:async () => ({name:"Store", email:"test@example.test", storefrontUrl:canonical, stripeCustomerId:null})};
  const connection = {access:async () => ({merchantId:merchant, accountId:"100", connectionEpoch:1} as MetaAccess)};
  const provider = {readAdIdentities:async (_:MetaAccess, ids:string[]) => ({
    unavailable:state.limited, identities:new Map(state.limited ? [] : ids.map(adId => [adId, {adId,adName:"First",accountId:"100",
      campaignId:"200",campaignName:"Summer",adSetId:"300",adSetName:"Audience"}] as const)),
  })};
  const verifier = new JourneyAdVerifier(prisma,repo,connection,provider,clock);
  const binding = {parent:async () => "cart"};
  const service = new AttributionService(repo,commerce,connection,
    {send:async () => {state.sent++;return {status:"sent",error:null};}},
    Buffer.alloc(32,7).toString("base64"),clock,undefined,new PrismaAttributionTouchRepository(prisma,clock,true),
    repo.journeyPurchases(binding));
  const bus = new InMemoryDomainEventBus();
  const bridge = new CheckoutPurchaseBridge(repo,commerce,service,bus,true,clock,binding,prisma,verifier);
  await repo.mutate(merchant,[],s => {
    s.connection.epoch = 1;
    s.connection.status = "connected";
    s.connection.account = {id:"100", name:"Account"};
    if (!external) s.campaigns.local = {id:"local",draft:{name:"Summer",destination:"store"},managed:true,createdByAgent:true,
      remoteAccountId:"100",remoteCampaignId:"200",remoteAdSetId:"300",remoteAdIds:["500","501"],
      products:[{storefrontUrl:canonical}]} as unknown as MetaAdsCampaign;
    return {result:null,records:external ? [] : [{key:"campaign-origin:local",kind:"audit",
      payload:{campaignId:"local",source:"agent"},createdAt:clock().toISOString()}]};
  });
  const cart = {merchantId:merchant,sessionId:"cart",sessionKind:"cart",revision:0} as const;
  const session = {...cart,sessionKind:"conversation",serverParent:cart} as const;
  const append = (sourceKey:string, adId?:string) => prisma.$transaction(tx => appendJourneyEvent(tx,{
    merchantId:merchant,sourceKey,occurredAt:clock(),session,channel:"whatsapp",stage:adId ? "ad_referral" : "entry",
    whatsappSessionId:"wa",referralAdId:adId,
  }));
  const capture = async () => {
    const dest = await service.adDestination(merchant,"local",canonical);
    await dest.bind("501");
    return service.captureStore(merchant,{...input,token:new URL(dest.url).searchParams.get("zyon_ad")!,entryReference:false});
  };
  const completed = () => bridge.completed({merchantId:merchant,eventType:"order.completed",payload:{external_order_id:"external"}});
  const purchase = () => prisma.salesJourneyPurchase.findFirstOrThrow({where:{merchantId:merchant,orderId:"order"}});
  const reconcile = () => service.reconcilePurchase(merchant,"order");
  return {prisma,sql,repo,state,append,capture,completed,purchase,reconcile,service,verifier,bus,bridge,commerce,clock};
}

test("Zyon_ORD_08", async t => {
  const f = await sale(t);
  await f.append("ad-a","500");
  f.state.time += 1000;
  await f.append("intent");
  f.state.time += 4000;
  const click = await f.capture();
  f.state.time += 120000;
  await f.completed();
  assert.equal((await f.purchase()).frozenAt,null);
  assert.equal(f.state.sent,0);
  await f.verifier.verify(merchant);
  await Promise.all([f.reconcile(),f.completed()]);
  const original = await f.purchase();
  assert.equal(original.creditedCampaignId,"local");
  assert.equal(original.creditedAdId,"501");
  assert.equal(original.attributionRule,"last_click_7d_v2");
  assert.equal(original.frozenAt?.getTime(),f.state.time);
  assert.deepEqual((original.entryOrigin as {adId:string}).adId,"500");
  assert.equal((original.entryOrigin as {adName:string}).adName,"First");
  assert.equal((original.entryOrigin as {observedAt:string}).observedAt,new Date(started).toISOString());
  assert.equal((original.creditedOrigin as {touchId:string}).touchId,click.id);
  assert.equal((original.creditedOrigin as {campaignName:string}).campaignName,"Summer");
  assert.equal((original.creditedOrigin as {channel:string}).channel,"storefront");
  await f.repo.mutate(merchant,[],s => {s.campaigns.local.draft.name="Winter";return {result:null};});
  f.state.time += 10000;
  f.state.refunded = 2000;
  await f.service.bindSession(merchant,"cart","checkout");
  await f.completed();
  const refreshed = await f.reconcile();
  assert.deepEqual(await f.purchase(),original);
  assert.equal(refreshed?.netRevenueCents,10000);
  assert.equal(refreshed?.attribution?.touchId,click.id);
  assert.equal(f.state.sent,1);
  assert.equal(await f.prisma.salesJourneyPurchase.count(),1);

  const expires = new Date(started + 72 * 3600000);
  await f.sql.query("INSERT INTO storefront_carts(id,merchant_id,session_id,expires_at) VALUES ('c',$1,'cart',$2)", [merchant,expires.toISOString()]);
  const retention = new JourneyRetention(f.prisma);
  const projector = new JourneyProjector(f.prisma,f.bus);
  assert.equal((await retention.expire(expires)).removed,1);
  assert.equal((await retention.expire(expires)).removed,0);
  await projector.apply(merchant);
  await f.completed();
  await f.reconcile();
  await projector.apply(merchant);
  assert.deepEqual(await f.purchase(),original);
  const retained=await f.prisma.salesJourney.findMany({where:{merchantId:merchant},include:{bindings:true}});
  assert.equal(retained.length,1);
  assert.equal(retained[0].entryChannel,"whatsapp");
  assert.equal(retained[0].entryAdId,"500");
  assert.equal(retained[0].bindings.some(b=>b.sessionKind==="cart" || b.parentKind==="cart"),false);
  assert.equal(await f.prisma.salesJourneyEvent.count({where:{merchantId:merchant,OR:[{sessionKind:"cart"},{parentKind:"cart"}]}}),0);
  const sales = new CampaignSalesQueryService({repo:f.repo,commerce:f.commerce,journeys:f.prisma.salesJourneyPurchase,
    clock:f.clock,timezone:async()=>"America/Sao_Paulo"});
  const summary = await sales.sales(merchant,"local",{since:"2026-12-21",until:"2026-12-21"});
  assert.deepEqual(summary.byAd?.map(r=>[r.adId,r.confirmedRevenueCents]),[["501",10000]]);
  // An explicit deletion of the order source must still remove the purchase.
  await retention.forget({merchantId:merchant,sessionKind:"checkout",sessionId:"checkout",revision:0});
  await projector.apply(merchant);
  assert.equal(await f.prisma.salesJourneyPurchase.count(),0);
});

test("external-only accounts reconcile pending evidence once without authorizing a purchase signal", async t => {
  const f = await sale(t,true);
  await f.append("ad-a","500");
  await f.append("entry");
  f.state.limited = true;
  await f.verifier.verify(merchant);
  f.state.time += 120000;
  await f.completed();
  assert.equal((await f.purchase()).frozenAt,null);
  assert.equal((await f.reconcile())?.adVerification,"unavailable");
  f.state.limited=false;
  await f.verifier.verify(merchant);
  const result = await f.reconcile();
  assert.equal(result?.campaignId,"existing-200");
  assert.equal(result?.source,"whatsapp");
  const order = await f.purchase();
  assert.equal(order.creditedAdId,"500");
  assert.deepEqual(order.entryOrigin,order.creditedOrigin);
  assert.equal(f.state.sent,0);
});

test("a late ad cannot invent entry, a post-payment referral cannot hold or change credit", async t => {
  const f = await sale(t);
  await f.append("entry");
  f.state.time += 10000;
  await f.capture();
  f.state.time += 120001;
  await f.append("after","500");
  await f.completed();
  const order = await f.purchase();
  assert.equal(order.entryOrigin,null);
  assert.equal(order.creditedAdId,"501");
  assert.ok(order.frozenAt);
});

test("a backlog larger than a projection batch keeps the confirmed order open until a consistent read", async t => {
  const f = await sale(t);
  await f.append("a","500");
  await f.append("intent");
  await f.verifier.verify(merchant);
  for (let i=0;i<17;i++) await f.append("another-stage-"+i);
  f.state.time += 1000;
  await f.capture();
  f.state.time += 120000;
  await f.completed();
  const waiting = (await f.repo.read(merchant)).purchases?.order;
  assert.equal(waiting?.adVerification,"pending");
  assert.equal(waiting?.fact.paidCents,12000);
  assert.equal(waiting?.campaignId,null);
  assert.equal(waiting?.attribution,undefined);
  assert.equal(f.state.sent,0);
  await f.reconcile();
  const order = await f.purchase();
  assert.equal((order.entryOrigin as {adId:string}).adId,"500");
  assert.equal(order.creditedAdId,"501");
  assert.ok(order.frozenAt);
});

test("a confirmed sale with no eligible ad stays unidentified after redelivery", async t => {
  const f = await sale(t);
  await f.append("intent");
  f.state.time += 120001;
  await f.completed();
  const purchase = await f.purchase();
  assert.equal(purchase.entryOrigin,null);
  assert.equal(purchase.creditedOrigin,null);
  assert.equal(purchase.creditedCampaignId,null);
  assert.ok(purchase.frozenAt);
  await f.capture();
  await f.completed();
  assert.deepEqual(await f.purchase(),purchase);
  assert.equal(f.state.sent,0);
});

test("browser reconciliation before order delivery honors a conversation linked to the checkout cart", async t => {
  const f = await sale(t,true);
  await f.append("ad","500");
  await f.append("intent");
  f.state.time += 120000;
  assert.equal(await f.service.browserPurchase(merchant,"checkout","order"),null);
  assert.equal((await f.repo.read(merchant)).purchases?.order.adVerification,"pending");
  await f.verifier.verify(merchant);
  await f.completed();
  const order = await f.purchase();
  assert.equal(order.creditedAdId,"500");
  assert.deepEqual(order.entryOrigin,order.creditedOrigin);
  assert.equal(order.frozenAt?.getTime(),f.state.time);
  assert.equal(f.state.sent,0);
});

async function listenForPayment(t: import("node:test").TestContext, f: Awaited<ReturnType<typeof sale>>) {
  f.bridge.onModuleInit();
  t.after(() => f.bridge.onModuleDestroy());
  await f.bridge.drain();
  await f.sql.query(`INSERT INTO checkout_sessions
    (id,merchant_id,session_id,global_user_id,conversation_id,cart,created_at,updated_at)
    VALUES ('id','store-a','checkout','buyer','cart','{"source":"storefront","cart_ref":"cart"}',now(),now())`);
  await f.sql.query("INSERT INTO completed_orders VALUES('order','store-a','checkout','external',120,'BRL',NULL,'2026-12-21')");
  return (status:string) => f.bus.publish({merchantId:merchant,eventType:"payment.status.changed",
    payload:{session_id:"checkout",status}});
}

test("external ad credit survives approval after the only order completion event", async t => {
  const f = await sale(t,true);
  const changed = await listenForPayment(t,f);
  await f.append("ad","500");
  await f.append("intent");
  f.state.paid = false;
  await f.completed();
  assert.equal(await f.prisma.salesJourneyPurchase.count(),0);
  f.state.time += 120000;
  f.state.paid = true;
  await changed("approved");
  await new JourneyProjector(f.prisma,f.bus).apply(merchant);
  await f.bridge.drain();
  const order = await f.purchase();
  assert.equal(order.creditedCampaignId,"existing-200");
  assert.equal(order.creditedAdId,"500");
  assert.equal(order.frozenAt?.getTime(),f.state.time);
  f.state.time += 60000;
  f.state.refunded = 2000;
  await changed("refunded");
  await f.bridge.drain();
  assert.deepEqual(await f.purchase(),order);
  assert.equal((await f.repo.read(merchant)).purchases?.order.netRevenueCents,10000);
  assert.equal(f.state.sent,0);
});

test("a payment status change alone never authorizes a new purchase signal", async t => {
  const f = await sale(t);
  const changed = await listenForPayment(t,f);
  const click = await f.capture();
  f.state.time += 120000;
  await changed("approved");
  assert.equal(f.state.sent,0);
  const purchase = await f.purchase();
  assert.equal(purchase.creditedAdId,"501");
  assert.equal((purchase.creditedOrigin as {touchId:string}).touchId,click.id);
  assert.equal((await f.repo.read(merchant)).purchases?.order.signalStatus,"not_authorized");
});

test("Zyon_SAFE_10", async t => {
  const {service,prisma} = await sale(t);
  const token = "v2.12345678-1234-1234-1234-123456789012";
  for (const sessionId of ["cart", "other-cart"]) {
    await assert.rejects(service.captureStore(merchant, {...input, sessionId, token}),
      {code:"attribution_origin_invalid", status:403});
  }
  const dest = await service.adDestination(merchant, "local", canonical);
  await dest.bind("501");
  await assert.rejects(service.captureStore(merchant,
    {...input, consent:false, token:new URL(dest.url).searchParams.get("zyon_ad")!}),
    {code:"attribution_consent_invalid", status:403});
  const rows = await prisma.salesJourneyRejection.findMany({orderBy:{reason:"asc"}});
  assert.deepEqual(rows.map(({merchantId,channel,reason,count}) => ({merchantId,channel,reason,count})), [
    {merchantId:merchant,channel:"storefront",reason:"invalid_origin",count:2},
    {merchantId:merchant,channel:"storefront",reason:"missing_consent",count:1},
  ]);
  assert.doesNotMatch(JSON.stringify(rows), /12345678|cart/);
  assert.equal(await prisma.salesJourneyEvent.count(), 0);
});
