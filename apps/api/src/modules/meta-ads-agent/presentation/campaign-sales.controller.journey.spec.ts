import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { campaignApprovalHttpFixture } from "./__tests__/campaign-approval-http-fixture.js";
import { CampaignSalesController } from "./campaign-sales.controller.js";
import { CampaignSalesQueryService } from "../application/campaign-sales-query.service.js";
import { CommerceContextAdapter } from "../infrastructure/commerce-context.adapter.js";
import { journeySales, paidAt } from "../application/__tests__/journey-sales.js";

const path = "/orders/ext-one/ad-origin";
async function setup(t:TestContext) {
  const http = await campaignApprovalHttpFixture(({repo,prisma}) => ({
    controllers:[CampaignSalesController],
    providers:[{provide:CampaignSalesQueryService,useValue:new CampaignSalesQueryService({
      repo,commerce:new CommerceContextAdapter(prisma,{} as never,{} as never,{} as never,{}),
      journeys:prisma.salesJourneyPurchase,timezone:async () => "America/Sao_Paulo",
    })}],
  }));
  t.after(http.closeHttp);
  const f = await journeySales(http,http.campaignId);
  await f.add("one");
  return {...f,request:http.request,campaignId:http.campaignId};
}

test("order origin HTTP grants owner and admin the two roles without caching private data",async t => {
  const f = await setup(t);
  for (const actor of ["owner-a","admin-a"]) {
    const response = await f.request(path,"GET",undefined,actor);
    assert.equal(response.status,200);
    assert.match(response.headers.get("cache-control") ?? "",/no-store/);
    const result = await response.json();
    assert.equal(result.orderId,"one");
    assert.equal(result.paidAt,paidAt);
    assert.equal(result.campaignId,f.campaignId);
    assert.equal(result.rule,"last_click_7d_v2");
    assert.deepEqual(result.origins.map(o => [o.roles[0].role,o.adId,o.adName,o.roles[0].channel]),[
      ["entry","500","First","whatsapp"],["credit","501","Second","storefront"],
    ]);
    assert.doesNotMatch(JSON.stringify(result),/private|touchId|accountId|sessionId|ctwaClid|accessToken/i);
  }
});

test("Zyon_SAFE_01",async t => {
  const f = await setup(t);
  for (const id of ["one","ext-one"]) {
    const response = await f.request("/orders/"+id+"/ad-origin","GET",undefined,"owner-b");
    assert.equal(response.status,404);
    const text = await response.text();
    assert.doesNotMatch(text,/Summer|First|Second|private|adName|adId/);
    assert.equal(text.includes(f.campaignId),false);
  }
  const denied = await f.request(path+"?merchantId=store-a","GET",undefined,"owner-b");
  assert.equal(denied.status,400);
  assert.doesNotMatch(await denied.text(),/Summer|First|Second/);
});

test("order origin HTTP rejects operational access, expired or absent session and extra fields",async t => {
  const f = await setup(t);
  for (const [actor,expected] of [["staff-a",403],["expired",401],[null,401]] as const) {
    const response = await f.request(path,"GET",undefined,actor);
    assert.equal(response.status,expected);
    assert.doesNotMatch(await response.text(),/Summer|First|Second|private|adId/);
  }
  assert.equal((await f.request(path+"?role=admin")).status,400);
  assert.equal((await f.request("/orders/%00/ad-origin")).status,400);
});

test("origin read failure never returns fabricated ad data",async t => {
  const f = await setup(t);
  await f.sql.query("ALTER TABLE sales_journey_purchases RENAME TO temporarily_unavailable");
  const response = await f.request(path);
  assert.equal(response.status,200);
  const order = await response.json();
  assert.equal(order.status,"unavailable");
  assert.deepEqual(order.origins,[]);
  assert.equal(order.campaignId,null);
  assert.doesNotMatch(JSON.stringify(order),/Summer|Second|private|prisma|sales_journey/);
});

const salesPath = (id:string) => "/campaigns/"+id+"/sales?since=2026-12-21&until=2026-12-21";

test("sales HTTP filters ad credit and currency before computing every total and page",async t => {
  const f = await setup(t);
  const campaign = salesPath(f.campaignId);
  await f.add("a",{last:f.entry});
  await f.add("other",{currency:"USD"});
  await f.add("old",{legacy:true});
  for(let i=0;i<10;i++) await f.add("b"+i);
  await f.sql.query("INSERT INTO returns VALUES('r','store-a','one');INSERT INTO return_refunds VALUES('r',2000,'COMPLETED')");
  const path = campaign+"&adId=501&currency=BRL";
  const response = await f.request(path);
  assert.equal(response.status,200);
  assert.match(response.headers.get("cache-control") ?? "",/no-store/);
  const first = await response.json();
  const second = await (await f.request(path+"&page=2")).json();
  for (const page of [first,second]) {
    assert.equal(page.adId,"501");
    assert.equal(page.dateBasis,"paidAt");
    assert.equal(page.paidOrders,11);
    assert.equal(page.currency,"BRL");
    assert.equal(page.confirmedRevenueCents,130000);
    assert.equal(page.refundedCents,2000);
    assert.equal(page.signalCounts.not_authorized,11);
    assert.equal(page.pages,2);
    assert.deepEqual(page.byAd,[{adId:"501",adName:"Second",currency:"BRL",paidOrders:11,confirmedRevenueCents:130000,refundedCents:2000}]);
  }
  const rows = [...first.orders,...second.orders];
  assert.deepEqual(rows.map(o=>o.orderId),["b0","b1","b2","b3","b4","b5","b6","b7","b8","b9","one"]);
  assert.equal(rows.reduce((sum,o)=>sum+o.netRevenueCents,0),first.confirmedRevenueCents);
  const onlyEntry = await (await f.request(campaign+"&adId=500")).json();
  assert.deepEqual(onlyEntry.orders.map(o=>o.orderId),["a"]);
  const unknown = await (await f.request(campaign+"&adId=unidentified")).json();
  assert.deepEqual(unknown.orders.map(o=>o.orderId),["old"]);
  assert.equal(unknown.byAd[0].adId,null);
  assert.equal(unknown.confirmedRevenueCents,12000);
});

test("sales HTTP denies same-name ad from another campaign, another merchant and staff",async t => {
  const f = await setup(t);
  await f.add("external",{last:{...f.credit,campaignId:"existing-201",remoteCampaignId:"201",adId:"502"}});
  const local = salesPath(f.campaignId);
  const external = salesPath("existing-201");
  for (const url of [local+"&adId=502",external+"&adId=501",external+"&adId=999"]) {
    const response = await f.request(url);
    assert.equal(response.status,404);
    assert.doesNotMatch(await response.text(),/Second|Summer|external|12000/);
  }
  for (const url of [local+"&adId=501",external+"&adId=502"]) {
    assert.equal((await f.request(url,"GET",undefined,"owner-b")).status,404);
    assert.equal((await f.request(url,"GET",undefined,"staff-a")).status,403);
    assert.equal((await f.request(url,"GET",undefined,null)).status,401);
  }
  const allowed = await f.request(external+"&adId=502");
  assert.equal(allowed.status,200);
  const result = await allowed.json();
  assert.deepEqual(result.orders.map(o=>o.orderId),["external"]);
  assert.equal(result.byAd[0].adId,"502");
  assert.equal(result.campaignId,"existing-201");
});

test("sales HTTP rejects ambiguous scope, invalid dates, ad names and duplicate filters",async t => {
  const f = await setup(t);
  const sales = salesPath(f.campaignId);
  for (const suffix of ["adId=501&adId=500","adId=Second","adId=","adId=501&merchantId=store-a","currency=brl",
    "currency=BRL&currency=USD","page=0","since=2026-12-19","adId=501&until=2026-12-19"]) {
    assert.equal((await f.request(sales+"&"+suffix)).status,400,suffix);
  }
  const earlier = sales.replaceAll("2026-12-21","2026-12-20")+"&adId=501";
  const page = await (await f.request(earlier)).json();
  assert.equal(page.status,"available");
  assert.equal(page.confirmedRevenueCents,0);
  assert.deepEqual(page.orders,[]);
});

test("sales HTTP entry-only external ad opens its campaign without receiving credit",async t => {
  const f = await setup(t);
  await f.add("first",{first:{...f.entry,campaignId:"existing-201",remoteCampaignId:"201",adId:"502"}});
  const response = await f.request(salesPath("existing-201")+"&adId=502");
  assert.equal(response.status,200);
  const page = await response.json();
  assert.equal(page.paidOrders,0);
  assert.equal(page.confirmedRevenueCents,0);
  assert.deepEqual(page.orders,[]);
});
