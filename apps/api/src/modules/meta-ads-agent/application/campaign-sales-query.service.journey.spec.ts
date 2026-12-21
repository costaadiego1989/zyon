import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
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
