import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { AddressInfo } from "node:net";
import { StorefrontController } from "../../storefront/presentation/http/storefront.controller.js";
import type { AttributionTouch } from "../domain/types.js";
import type { MetaAdsProduct, CheckoutSession } from "@zyon/shared-types";
import { RealtimeCapabilityService } from "../../../shared/auth/realtime-capability.js";
import { applicationFixture } from "../application/__tests__/fixture.js";
import { AttributionService } from "../application/attribution.service.js";
import { MetaAdsAgentService } from "../application/meta-ads-agent.service.js";
import { META_ADS_SESSION_BINDING, type MetaAccess, type PaidOrderFact } from "../domain/types.js";
import { CheckoutSessionBindingAdapter } from "../infrastructure/checkout-session-binding.adapter.js";
import { AttributionController } from "./attribution.controller.js";
import { MetaAdsHttpErrorFilter } from "./meta-ads-agent.controller.js";
import {PrismaAttributionTouchRepository} from '../infrastructure/prisma-attribution-touch.repository.js';
async function fixture(t: import("node:test").TestContext) {
  const f = await applicationFixture(); let sent = 0;
  await f.repo.mutate("store-a", [], state => { state.campaigns["campaign-a"] = { id: "campaign-a", draft: { name: "Campanha", destination: "store", priority: "paid_sales", variantIds: [], mediaIds: [], budget: null, country: "BR", headline: "", primaryText: "" }, products: [{storefrontUrl:"https://store.example.test/store/loja?product=p1"} as MetaAdsProduct], createdByAgent: true, managed: true, remoteCampaignId: "200", remoteAdSetId: "300", remoteAdIds: ["500","501"], remoteAccountId: "100", status: "active_unconfirmed", createdAt: f.clock().toISOString(), updatedAt: f.clock().toISOString() }; state.connection.status = "connected"; state.connection.account = {id:"100", name:"Account"}; state.connection.dataset = { id: "120", name: "Compras" }; return { result: null, records: [{ key: "campaign-origin:campaign-a", kind: "audit", payload: { source: "agent", campaignId: "campaign-a" }, createdAt: f.clock().toISOString() }] }; });
  const fact: PaidOrderFact = { merchantId: "store-a", orderId: "canonical-a", sessionId: "checkout-a", paid: true, paidAt: f.clock().toISOString(), currency: "BRL", paidCents: 10000, refundedCents: 0, costCents: null, costCoverage: "unavailable" };
  f.commerce.paidOrder = async (merchantId, orderId) => merchantId === "store-a" && ["canonical-a", "external-a"].includes(orderId) ? { ...fact } : null;
  const attribution = new AttributionService(f.repo, f.commerce, { access: async () => ({ accountId: "100", connectionEpoch: 1 } as MetaAccess) }, { send: async () => { sent++; return { status: "sent", error: null }; } }, Buffer.alloc(32, 3).toString("base64"), f.clock,undefined,new PrismaAttributionTouchRepository(f.prisma,f.clock));
  const binding = new CheckoutSessionBindingAdapter({ getSession: async (merchantId, sessionId) => merchantId === "store-a" && ["checkout-a", "checkout-other"].includes(sessionId) ? { merchantId, sessionId, cart: { source: "storefront", cart_ref: sessionId === "checkout-a" ? "conversation-a" : "conversation-other" } } as unknown as CheckoutSession : undefined });
  const capabilities = new RealtimeCapabilityService("local-capability-test-secret-with-32-characters");
  @Module({ controllers: [AttributionController], providers: [{ provide: AttributionService, useValue: attribution }, { provide: MetaAdsAgentService, useValue: { repo: f.repo, commerce: f.commerce } }, { provide: META_ADS_SESSION_BINDING, useValue: binding }, { provide: RealtimeCapabilityService, useValue: capabilities }, MetaAdsHttpErrorFilter] }) class AttributionTestModule {}
  const app = await NestFactory.create(AttributionTestModule, { logger: false }); await app.listen(0, "127.0.0.1"); const base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/storefront/conversations/conversation-a/meta-ads`;
  t.after(async () => {await app.close(); await f.close();});
  const make = async (id: string) => {
    const destination = await attribution.adDestination("store-a", "campaign-a", "https://store.example.test/store/loja?product=p1");
    await destination.bind(id);
    return new URL(destination.url).searchParams.get("zyon_ad")!;
  };
  const token = await make("500");
  const origin = "https://store.example.test";
  const start = await StorefrontController.prototype.startConversation.call({
    aiIdentity: {resolve: () => ({userId: "visitor:a", token: "visitor"})}, capabilities,
    startStoreConversation: {execute: async () => ({conversation_id:"conversation-a", merchant_id:"store-a"})},
  } as never, {merchant_id:"store-a", entry_reference:token}, {headers:{origin}});
  const proof = capabilities.renewConversation(start.conversation_token, "conversation-a", origin).token;
  const post = (body: object, credential = proof, action = "attribution") => fetch(base+"/"+action, {
    method:"POST", headers: {"Content-Type":"application/json", Authorization:"Bearer "+credential, origin}, body: JSON.stringify(body),
  });
  const rows = async () => (await f.repo.listRecords<AttributionTouch>("store-a","attribution_touch")).map(row => row.payload);
  const other = (merchantId: string, resourceId: string) => capabilities.issue({purpose:"storefront-conversation", merchantId, resourceId, origin}).token;
  return {post, rows, make, other, body: {token, consent:true, consentVersion:"v3", idempotencyKey:"first"}};
}

test("Zyon_ADS_02", async t => {
  const {post, rows, make, body} = await fixture(t);
  const first = await post(body);
  assert.equal(first.status,201);
  const [touch] = await rows();
  assert.deepEqual(await first.json(), {receiptId:touch.id, campaignId:"campaign-a"});
  assert.equal(touch.sessionId, "conversation-a");
  assert.equal(touch.adReference?.adId, "500");
  assert.equal(touch.entryReference, true);
  assert.equal((await post({...body,token:await make("501"),idempotencyKey:"second"})).status,201);
  assert.equal((await rows()).find(r => r.adReference?.adId === "501")?.entryReference, false);
});

test("Zyon_ADS_04", async t => {
  const {post, rows, body, other} = await fixture(t);
  assert.equal((await post({...body, utm_campaign:"local"})).status,400);
  assert.equal((await post({...body, adId:"500"})).status,400);
  assert.equal((await post({...body, token:"500"})).status,403);
  assert.equal((await post({...body, token:body.token+"0"})).status,403);
  assert.equal((await post(body,other("store-b","conversation-a"))).status,403);
  assert.equal((await post(body,other("store-a","conversation-b"))).status,403);
  assert.equal((await post(body,"invalid")).status,401);
  assert.deepEqual(await rows(),[]);
});

test("an ad-specific origin cannot be recorded without consent or after withdrawal", async t => {
  const {post, rows, body} = await fixture(t);
  assert.equal((await post({...body,consent:false})).status,403);
  assert.equal((await post({},undefined,"revoke")).status,201);
  assert.equal((await post(body)).status,403);
  assert.deepEqual(await rows(),[]);
});
