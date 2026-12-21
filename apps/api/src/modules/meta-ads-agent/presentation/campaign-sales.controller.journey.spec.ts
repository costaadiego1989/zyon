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
