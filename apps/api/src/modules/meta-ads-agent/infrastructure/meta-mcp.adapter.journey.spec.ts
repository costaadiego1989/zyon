import assert from "node:assert/strict";
import test from "node:test";
import type { MetaAccess } from "../domain/types.js";
import { MetaMcpAdapter } from "./meta-mcp.adapter.js";

const access: MetaAccess = { merchantId: "shop", accountId: "100", connectionEpoch: 1, accessToken: "test",
  clientConversationId: "12345678901234567890", pageId: "110", datasetId: "120", catalogId: null, whatsappId: null };

function fixture() {
  const state = { limited: false, setCampaign: "200", adAccount: "100", omit: "" };
  const reads: Array<{ level: string; object_ids: string[] }> = [];
  const request: typeof fetch = async (_, init) => {
    const { id, method, params } = JSON.parse(String(init?.body));
    if (method === "notifications/initialized") return new Response(null, {status: 202});
    if (state.limited) return new Response(null, {status: 429});
    const response = (result: unknown) => Response.json({ jsonrpc: "2.0", id, result });
    if (method === "initialize") return response({protocolVersion: "2025-03-26"});
    if (method === "tools/list") return response({tools: ["ads_get_ad_accounts", "ads_get_field_context", "ads_get_ad_entities"].map(name => ({name}))});
    const args = params.arguments;
    if (params.name === "ads_get_ad_accounts") return response({structuredContent: {
      ad_accounts: [{ad_account_id: "100", is_queryable: true, is_ads_mcp_enabled: true}],
    }});
    if (params.name === "ads_get_field_context") return response({structuredContent: {
      fields: args.field_names.filter((n: string) => n !== state.omit).map((name: string) => ({name, levels: ["campaign", "ad", "adset"]})), unknown_fields: [],
    }});
    reads.push(args);
    const entities = args.level === "ad" ? args.object_ids.map((adId: string) => ({
      id: adId, account_id: state.adAccount, campaign_id: "200", adset_id: "300", name: adId === "500" ? "A" : null,
    })) : args.level === "adset" ? [{id: "300", account_id: "100", campaign_id: state.setCampaign, name: "Set"}]
      : [{id: "200", account_id: "100", name: "Campaign"}];
    return response({structuredContent: {ad_entities: JSON.stringify(entities)}});
  };
  return {adapter: new MetaMcpAdapter({}, request), reads, state};
}

test("batch verifies all parents and keeps IDs without names", async () => {
  const {adapter, reads} = fixture();
  const result = await adapter.readAdIdentities(access, ["500", "501", "500"]);
  assert.deepEqual(result.identities.get("500"), {accountId: "100", campaignId: "200", campaignName: "Campaign",
    adSetId: "300", adSetName: "Set", adId: "500", adName: "A"});
  assert.equal(result.identities.get("501")?.adName, null);
  assert.deepEqual(reads.map(r => [r.level, r.object_ids]), [["ad", ["500", "501"]], ["adset", ["300"]], ["campaign", ["200"]]]);
});

test("foreign accounts and mismatched or unverifiable parents fail closed", async () => {
  for (const change of [{adAccount: "999"}, {setCampaign: "888"}, {omit: "campaign_id"}]) {
    const {state, adapter} = fixture();
    Object.assign(state, change);
    assert.equal((await adapter.readAdIdentities(access, ["500"])).identities.size, 0);
  }
});

test("rate limits retain only confirmed data in the same store, account and connection revision", async () => {
  const {adapter, state} = fixture();
  await adapter.readAdIdentities(access, ["500"]);
  state.limited = true;
  const result = await adapter.readAdIdentities(access, ["500", "501"]);
  assert.equal(result.unavailable, true);
  assert.deepEqual([...result.identities.keys()], ["500"]);
  for (const change of [{accountId: "999"}, {merchantId: "foreign"}, {connectionEpoch: 2}]) {
    assert.equal((await adapter.readAdIdentities({...access, ...change}, ["500"])).identities.size, 0);
  }
});
