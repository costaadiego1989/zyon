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
