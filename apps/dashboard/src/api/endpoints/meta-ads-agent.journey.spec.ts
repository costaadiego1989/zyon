import { expect, test } from "vitest";
import type { MetaAdsOriginLine, MetaAdsCampaignSalesQuery } from "@zyon/shared-types";
import { metaAdsAgentEndpoints } from "./meta-ads-agent.js";

function client(payload:unknown, status=200) {
  const calls:{url:string;init:RequestInit}[] = [];
  const api = metaAdsAgentEndpoints("https://api.example.test",async(url,init)=>{
    calls.push({url:String(url),init:init ?? {}});
    return Response.json(payload,{status});
  });
  return {api,calls};
}
const range = {since:"2026-12-20",until:"2026-12-21"};
const paidAt = "2026-12-21T03:00:00.000Z";
const roles: MetaAdsOriginLine[] = [
  {campaignId:"local",campaignName:"A",adSetId:"30",adSetName:"Group",adId:"500",adName:"First",precision:"ad",
    roles:[{role:"entry",channel:"whatsapp",observedAt:"2026-12-20T20:00:00.000Z"}]},
  {campaignId:"existing-201",campaignName:"B",adSetId:"31",adSetName:null,adId:"501",adName:"Second",precision:"ad",
    roles:[{role:"credit",channel:"storefront",observedAt:"2026-12-21T02:55:00.000Z"}]},
];

test("a credited ad opens its sales with the payment window, currency and allowed filters only",async()=>{
  const {api,calls} = client({orderId:"one",paidAt,status:"identified",origins:roles});
  const order = await api.orderAdOrigin("ext/one");
  expect(calls[0].url).toBe("https://api.example.test/v1/meta-ads-agent/orders/ext%2Fone/ad-origin");
  expect(order.origins).toEqual(roles);
  expect(order.paidAt).toBe(paidAt);
  const credit = order.origins!.find(line=>line.roles.some(r=>r.role==="credit"))!;
  const input = {...range,page:2,adId:credit.adId!,currency:"BRL",merchantId:"foreign",campaignName:"ignored"};
  const sales = client({dateBasis:"paidAt",timezone:"America/Sao_Paulo",status:"available",currency:"BRL",
    byAd:[{adId:"501",adName:"Second",currency:"BRL",paidOrders:1,confirmedRevenueCents:10000,refundedCents:2000}],
    orders:[{orderId:"one",paidAt,origin:order}]});
  const controller = new AbortController();
  const page = await sales.api.campaignSales(credit.campaignId,input,controller.signal);
  expect(sales.calls[0].url).toBe("https://api.example.test/v1/meta-ads-agent/campaigns/existing-201/sales?since=2026-12-20&until=2026-12-21&page=2&adId=501&currency=BRL");
  expect(sales.calls[0].init).toMatchObject({method:"GET",credentials:"include"});
  expect(sales.calls[0].init.signal).toBe(controller.signal);
  expect(page.dateBasis).toBe("paidAt");
  expect(page.timezone).toBe("America/Sao_Paulo");
  expect(page.byAd?.[0]).toEqual({adId:"501",adName:"Second",currency:"BRL",paidOrders:1,confirmedRevenueCents:10000,refundedCents:2000});
  expect(page.orders[0].origin.origins).toEqual(roles);
  expect(page.orders[0].paidAt).toBe(paidAt);
});

test("order reads distinguish awaiting payment, ongoing verification and rate limiting",async()=>{
  for (const payload of [
    {orderId:"one",status:"unpaid",paidAt:null,origins:[]},
    {orderId:"one",status:"processing",paidAt,adVerification:"pending",origins:[]},
    {orderId:"one",status:"unavailable",paidAt,adVerification:"unavailable",origins:[]},
  ]) {
    const {api,calls} = client(payload);
    const controller = new AbortController();
    expect(await api.orderAdOrigin("one",controller.signal)).toEqual(payload);
    controller.abort();
    expect(calls[0].init.signal?.aborted).toBe(true);
    expect(calls).toHaveLength(1);
  }
});

test("unidentified ad and unavailable totals retain their meaning on the wire",async()=>{
  const unavailable = {status:"unavailable",confirmedRevenueCents:null,paidOrders:null,byAd:null,byCurrency:null,orders:[]};
  const {api,calls} = client(unavailable);
  const input:MetaAdsCampaignSalesQuery = {...range,adId:"unidentified",currency:"USD"};
  expect(await api.campaignSales("c/1",input)).toEqual(unavailable);
  expect(calls[0].url).toBe("https://api.example.test/v1/meta-ads-agent/campaigns/c%2F1/sales?since=2026-12-20&until=2026-12-21&adId=unidentified&currency=USD");
  const forbidden = client({message:"forbidden"},403);
  await expect(forbidden.api.campaignSales("c/1",input)).rejects.toMatchObject({status:403});
  expect(forbidden.calls).toHaveLength(1);
});

test("mixed currencies return distinct totals without assuming a single currency",async()=>{
  const byCurrency = ["BRL","USD"].map(currency=>({currency,paidOrders:1,confirmedRevenueCents:10000,refundedCents:0}));
  const {api} = client({status:"available",currency:null,confirmedRevenueCents:null,byCurrency});
  const page = await api.campaignSales("local",range);
  expect(page.currency).toBeNull();
  expect(page.confirmedRevenueCents).toBeNull();
  expect(page.byCurrency).toEqual(byCurrency);
});
