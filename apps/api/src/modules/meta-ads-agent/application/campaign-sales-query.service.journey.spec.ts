import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { CommerceContextAdapter } from "../infrastructure/commerce-context.adapter.js";
import { CampaignSalesQueryService } from "./campaign-sales-query.service.js";
import { testDatabase } from "../infrastructure/__tests__/database.js";
import { journeySales, frozenAt, paidAt } from "./__tests__/journey-sales.js";

async function setup(t:TestContext) {
  const db = await testDatabase();
  t.after(db.close);
  return journeySales(db);
}

test("order origin reads both frozen identities by canonical id, without private evidence", async t => {
  const f = await setup(t);
  await f.add("one");
  const order = await f.origin("ext-one");
  assert.deepEqual(order,await f.origin("one"));
  assert.equal(order.orderId,"one");
  assert.equal(order.status,"identified");
  assert.equal(order.rule,"last_click_7d_v2");
  assert.equal(order.paidAt,paidAt);
  assert.equal(order.frozenAt,frozenAt);
  assert.equal(order.campaignName,"Summer");
  assert.equal(order.observedAt,f.credit.observedAt);
  assert.equal(order.source,"store");
  const expected = {campaignId:"local",campaignName:"Summer",adSetId:"300",adSetName:"Audience",precision:"ad"};
  assert.deepEqual(order.origins,[
    {...expected,adId:"500",adName:"First",roles:[{role:"entry",channel:"whatsapp",observedAt:f.entry.observedAt}]},
    {...expected,adId:"501",adName:"Second",roles:[{role:"credit",channel:"storefront",observedAt:f.credit.observedAt}]},
  ]);
  assert.doesNotMatch(JSON.stringify(order),/private|touchId|accountId|Renamed/);
});

test("one ad with two clicks retains both channels and timestamps in one row", async t => {
  const f = await setup(t);
  await f.add("same",{last:{...f.credit,adId:"500",adName:"First"}});
  const {origins} = await f.origin("same");
  assert.equal(origins?.length,1);
  assert.equal(origins![0].adId,"500");
  assert.deepEqual(origins![0].roles,[
    {role:"entry",channel:"whatsapp",observedAt:f.entry.observedAt},
    {role:"credit",channel:"storefront",observedAt:f.credit.observedAt},
  ]);
});

test("campaign-only proof and legacy purchases cannot invent an ad or entry", async t => {
  const f = await setup(t);
  await f.add("limited",{first:null,last:{...f.credit,precision:"campaign",adSetId:null,adSetName:null,adId:null,adName:null}});
  await f.add("old",{legacy:true});
  for (const id of ["limited","old"]) {
    const order = await f.origin(id);
    assert.equal(order.status,"identified");
    assert.equal(order.rule,id==="old" ? "legacy":"last_click_7d_v2");
    assert.deepEqual(order.origins,[{precision:"campaign",campaignId:"local",campaignName:id==="old"?"Renamed":"Summer",
      adSetId:null,adSetName:null,adId:null,adName:null,roles:[{role:"credit",channel:"storefront",
        observedAt:id==="old" ? null : f.credit.observedAt}]}]);
  }
});

test("a missing eligible click never reclassifies a paid order or erases the entry", async t => {
  const f = await setup(t);
  await f.add("unknown",{last:null});
  const order = await f.origin("unknown");
  assert.equal(order.status,"unidentified");
  assert.equal(order.campaignId,null);
  assert.equal(order.source,null);
  assert.equal(order.origins?.length,1);
  assert.equal(order.origins![0].adId,"500");
  assert.equal(order.origins![0].roles[0].role,"entry");
});

test("unpaid, ad verification pending, rate limit and missing order remain distinct",async t => {
  const f = await setup(t);
  await f.add("waiting",{paid:false});
  await f.add("processing",{verification:"pending"});
  await f.add("limited",{verification:"unavailable"});
  const waiting = await f.origin("waiting");
  assert.equal(waiting.status,"unpaid");
  assert.equal(waiting.paidAt,null);
  for (const id of ["processing","limited"]) {
    const order = await f.origin(id);
    assert.equal(order.status,id==="processing"?"processing":"unavailable");
    assert.equal(order.adVerification,id==="processing"?"pending":"unavailable");
    assert.equal(order.paidAt,paidAt);
    assert.equal(order.frozenAt,null);
    assert.deepEqual(order.origins,[]);
  }
  await assert.rejects(f.origin("missing"),{code:"order_not_found"});
});

test("external verified ad keeps its name and id until the connected account changes",async t => {
  const f = await setup(t);
  await f.add("other",{first:null,last:{...f.credit,campaignId:"existing-201",remoteCampaignId:"201",adId:"502",adName:null}});
  const order = await f.origin("other");
  assert.equal(order.campaignId,"existing-201");
  assert.equal(order.origins![0].adId,"502");
  assert.equal(order.origins![0].adName,null);
  await f.repo.mutate("store-a",[],state=>{state.connection.account!.id="999";return {result:null};});
  const changed = await f.origin("other");
  assert.equal(changed.status,"unavailable");
  assert.deepEqual(changed.origins,[]);
  assert.doesNotMatch(JSON.stringify(changed),/Summer|existing-201|502/);
});

const day = {since:"2026-12-21",until:"2026-12-21"};
const total = (currency:string,paidOrders:number,confirmedRevenueCents:number,refundedCents=0) =>
  ({currency,paidOrders,confirmedRevenueCents,refundedCents});

test("Zyon_REV_03",async t => {
  const f = await setup(t);
  await f.add("one");
  assert.equal((await f.origin("ext-one")).orderId,"one");
  await f.repo.mutate("store-a",[],s=>{
    s.purchases!["ext-one"] = {...s.purchases!.one,orderId:"ext-one",eventId:"retry-external"};
    return {result:null};
  });
  for (const pass of [1,2]) {
    const page = await f.service.sales("store-a","local",day);
    assert.equal(page.paidOrders,1,"pass "+pass);
    assert.equal(page.confirmedRevenueCents,12000);
    assert.deepEqual(page.orders.map(o=>o.orderId),["one"]);
    assert.deepEqual(page.byAd,[{...total("BRL",1,12000),adId:"501",adName:"Second"}]);
    assert.deepEqual(page.orders[0].origin,await f.origin("one"));
  }
  assert.equal(await f.prisma.salesJourneyPurchase.count(),1);
  const commerce = new CommerceContextAdapter(f.prisma,{} as never,{} as never,{} as never,{});
  const deliveries = await Promise.all(["one","ext-one","one"].map(id=>commerce.paidOrder("store-a",id)));
  assert.deepEqual(deliveries.map(fact=>fact?.orderId),["one","one","one"]);
  const replay = new CampaignSalesQueryService({repo:f.repo,journeys:f.prisma.salesJourneyPurchase,
    commerce:{paidOrder:commerce.paidOrder.bind(commerce),paidOrders:async()=>deliveries.map(fact=>fact!)},
    timezone:async()=>"America/Sao_Paulo"});
  const repeated = await replay.sales("store-a","local",day);
  assert.deepEqual(repeated.byAd,[{...total("BRL",1,12000),adId:"501",adName:"Second"}]);
  assert.deepEqual(repeated.orders.map(o=>o.orderId),["one"]);
});

test("Zyon_REV_04",async t => {
  const f = await setup(t);
  await f.add("one");
  await f.sql.query(`
    INSERT INTO returns VALUES('r','store-a','ext-one'),('waiting','store-a','one'),('foreign','store-b','one');
    INSERT INTO return_refunds VALUES('r',2000,'COMPLETED'),('waiting',5000,'PENDING'),('foreign',4000,'COMPLETED');
  `);
  const page = await f.service.sales("store-a","local",day);
  assert.deepEqual(page.byAd,[{...total("BRL",1,10000,2000),adId:"501",adName:"Second"}]);
  assert.equal(page.confirmedRevenueCents,10000);
  assert.equal(page.orders[0].paidCents,12000);
  assert.equal(page.orders[0].refundedCents,2000);
  assert.equal(page.orders[0].netRevenueCents,10000);
  await f.sql.query("UPDATE return_refunds SET amount_in_cents=14000 WHERE return_id='r'");
  const refunded = await f.service.sales("store-a","local",day);
  assert.equal(refunded.confirmedRevenueCents,0);
  assert.equal(refunded.paidOrders,1);
  assert.equal(refunded.orders[0].netRevenueCents,0);
  assert.deepEqual(refunded.byAd,[{...total("BRL",1,0,12000),adId:"501",adName:"Second"}]);
});

test("Zyon_REV_05",async t => {
  const f = await setup(t);
  await f.add("brl");
  await f.add("usd",{currency:"USD"});
  await f.sql.query("INSERT INTO returns VALUES('r','store-a','usd'); INSERT INTO return_refunds VALUES('r',3000,'COMPLETED')");
  const page = await f.service.sales("store-a","local",day);
  assert.equal(page.status,"available");
  assert.equal(page.paidOrders,2);
  assert.equal(page.currency,null);
  assert.equal(page.confirmedRevenueCents,null);
  assert.equal(page.refundedCents,null);
  assert.deepEqual(page.byCurrency,[total("BRL",1,12000),total("USD",1,9000,3000)]);
  assert.deepEqual(page.byAd,page.byCurrency!.map(totals=>({...totals,adId:"501",adName:"Second"})));
  assert.deepEqual(page.orders.map(o=>[o.orderId,o.currency,o.netRevenueCents]),[["brl","BRL",12000],["usd","USD",9000]]);
});

test("Zyon_REV_08",async t => {
  const f = await setup(t);
  await f.add("start");
  await f.add("end",{payment:"2026-12-22T02:59:59.999Z"});
  await f.add("next",{payment:"2026-12-22T03:00:00.000Z"});
  await f.add("waiting",{paid:false});
  const earlier = await f.service.sales("store-a","local",{since:"2026-12-20",until:"2026-12-20"});
  assert.equal(earlier.confirmedRevenueCents,0);
  const page = await f.service.sales("store-a","local",day);
  assert.equal(page.dateBasis,"paidAt");
  assert.equal(page.timezone,"America/Sao_Paulo");
  assert.equal(page.confirmedRevenueCents,24000);
  assert.deepEqual(page.orders.map(o=>[o.orderId,o.paidAt]),[["end","2026-12-22T02:59:59.999Z"],["start",paidAt]]);
  const next = await f.service.sales("store-a","local",{since:"2026-12-22",until:"2026-12-22"});
  assert.deepEqual(next.orders.map(o=>o.orderId),["next"]);
  assert.equal(next.byAd![0].confirmedRevenueCents,12000);
});

test("ad and unknown groups reconcile across pages including legacy receipts and reversed roles",async t => {
  const f = await setup(t);
  await f.add("old",{legacy:true});
  await f.add("limited",{last:{...f.credit,adId:null,adName:null,adSetId:null,adSetName:null,precision:"campaign"}});
  await f.add("unknown",{last:null});
  await f.add("other",{first:f.credit,last:f.entry});
  for (let i=0;i<10;i++) await f.add("order-"+i);
  const first = await f.service.sales("store-a","local",day);
  const second = await f.service.sales("store-a","local",{...day,page:2});
  assert.equal(first.pages,2);
  assert.equal(first.page,1);
  assert.equal(second.page,2);
  assert.deepEqual(first.byAd,second.byAd);
  assert.equal(first.paidOrders,13);
  assert.equal(first.confirmedRevenueCents,156000);
  assert.deepEqual(first.byCurrency,[total("BRL",13,156000)]);
  assert.deepEqual(first.byAd,[
    {...total("BRL",1,12000),adId:"500",adName:"First"},
    {...total("BRL",10,120000),adId:"501",adName:"Second"},
    {...total("BRL",2,24000),adId:null,adName:null},
  ]);
  const orders = [...first.orders,...second.orders];
  assert.equal(new Set(orders.map(o=>o.orderId)).size,13);
  assert.equal(orders.reduce((sum,o)=>sum+o.netRevenueCents,0),first.confirmedRevenueCents);
  assert.equal(orders.some(o=>o.orderId==="unknown"),false);
});

test("external sales require frozen campaign, merchant and current account and do not import campaigns",async t => {
  const f = await setup(t);
  await f.add("external",{last:{...f.credit,campaignId:"existing-201",remoteCampaignId:"201",adId:"502"}});
  const page = await f.service.sales("store-a","existing-201",day);
  assert.deepEqual(page.byAd,[{...total("BRL",1,12000),adId:"502",adName:"Second"}]);
  assert.equal((await f.service.sales("store-a","local",day)).paidOrders,0);
  assert.equal((await f.repo.read("store-a")).campaigns["existing-201"],undefined);
  await assert.rejects(f.service.sales("store-a","existing-202",day),{code:"campaign_not_found"});
  await assert.rejects(f.service.sales("store-b","existing-201",day),{code:"campaign_not_found"});
  await f.repo.mutate("store-a",[],s=>{s.connection.account!.id="999";return {result:null};});
  await assert.rejects(f.service.sales("store-a","existing-201",day),{code:"campaign_not_found"});
  await assert.rejects(f.service.sales("store-a","local",day),{code:"campaign_not_found"});
});

test("pending enrichment retains proven totals, failure of payment reconciliation returns no totals",async t => {
  const f = await setup(t);
  await f.add("one");
  await f.add("limited",{verification:"unavailable"});
  const page = await f.service.sales("store-a","local",day);
  assert.equal(page.adVerification,"unavailable");
  assert.deepEqual(page.byAd,[{...total("BRL",1,12000),adId:"501",adName:"Second"}]);
  await f.sql.query("UPDATE payment_intents SET approved_amount_cents=1000 WHERE id='one'");
  const unavailable = await f.service.sales("store-a","local",day);
  assert.equal(unavailable.status,"unavailable");
  assert.equal(unavailable.confirmedRevenueCents,null);
  assert.equal(unavailable.byAd,null);
  assert.equal(unavailable.byCurrency,null);
  assert.deepEqual(unavailable.orders,[]);
});
