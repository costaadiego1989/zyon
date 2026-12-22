import "reflect-metadata";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import test, { type TestContext } from "node:test";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { RealtimeCapabilityService } from "../../../../shared/auth/realtime-capability.js";
import { AiUserRateLimitService } from "../../../../shared/http/ai-user-rate-limit.service.js";
import { PRISMA_CLIENT } from "../../../../shared/persistence/persistence.module.js";
import { AuthCookieService } from "../../../auth/domain/services/auth-cookie.service.js";
import { JwtService } from "../../../auth/domain/services/jwt.service.js";
import { journeyDatabase } from "../../../checkout/__tests__/journey-database.js";
import { GenerateNudgeUseCase } from "../../application/use-cases/generate-nudge.use-case.js";
import type { NudgeCopyInput } from "../../domain/ports/conversation.port.js";
import { STOREFRONT_CART_PORT } from "../../domain/ports/storefront-cart.port.js";
import { StorefrontController } from "./storefront.controller.js";

const merchantId = "test-shop", sessionId = "test-session";
const ai = { mode: "ai", revision: 1, tone: "friendly" };
const body = { conversation_id: sessionId, trigger: "idle_30_seconds", revision: 1 };

async function setup(t: TestContext) {
  const { sql, prisma } = await journeyDatabase(t);
  await sql.query(await readFile(new URL(
    "../../../../../prisma/migrations/20260501133000_checkout_settings_module/migration.sql", import.meta.url), "utf8"));
  await sql.query(`ALTER TABLE checkout_settings ADD COLUMN advanced_rules jsonb NOT NULL DEFAULT '[]';
    CREATE TABLE support_tickets(id text, merchant_id text, session_id text, status text);
    CREATE TABLE payment_intents(id text, merchant_id text, session_id text, status text)`);
  await prisma.checkoutSetting.create({ data: { merchantId, mode: "proactive", widgetBehavior: {}, suppressionRules: {}, handoff: {},
    interventionPolicy: { idlePolicies: { storefront: ai } }, triggerRules: [{ trigger: "idle_30_seconds", enabled: true }] } });
  await prisma.storefrontCart.createMany({ data: [merchantId, "foreign"].map(store => ({ merchantId: store,
    sessionId, items: [{ quantity: 1, name: "PRIVATE" }], expiresAt: new Date(Date.now() + 60000) })) });
  const calls: NudgeCopyInput[] = [];
  const options = { beforeReturn: async () => {}, attempts: 0 };
  const port = { generateNudge: async (context: NudgeCopyInput) => {
    calls.push(context);
    await options.beforeReturn();
    return { schemaVersion: 1, merchantId: context.merchantId, requestId: context.reviewRequestId,
      reviewId: randomUUID(), offerIndex: null, message: context.stage === "cart" ? "Vamos revisar o carrinho?" : "Quer comparar opções?" };
  } };
  const useCase = new GenerateNudgeUseCase(port as never, prisma);
  const capabilities = new RealtimeCapabilityService("local-nudge-capability-secret-at-least-32");
  const access = capabilities.issue({ purpose: "storefront-conversation", merchantId, resourceId: sessionId, aiUserId: "visitor:buyer" });
  const limiter = new AiUserRateLimitService({ hit: async (key: string, limit: number, window: number) => {
    assert.match(key, /^ai:nudge:/);
    assert.equal(window, 60_000);
    return { allowed: ++options.attempts <= limit, retryAfterMs: 1000 };
  } } as never);
  const unrelated = Reflect.getMetadata("design:paramtypes", StorefrontController) as Function[];
  @Module({
    controllers: [StorefrontController],
    providers: [
      ...unrelated.filter(token => token && token !== Object).map(provide => ({ provide, useValue: {} })),
      { provide: STOREFRONT_CART_PORT, useValue: {} }, { provide: JwtService, useValue: {} }, { provide: AuthCookieService, useValue: {} },
      { provide: RealtimeCapabilityService, useValue: capabilities }, { provide: PRISMA_CLIENT, useValue: prisma },
      { provide: GenerateNudgeUseCase, useValue: useCase }, { provide: AiUserRateLimitService, useValue: limiter },
    ],
  })
  class TestModule {}
  const app = await NestFactory.create(TestModule, { logger: false, abortOnError: false });
  await app.listen(0, "127.0.0.1");
  t.after(() => app.close());
  const endpoint = "http://127.0.0.1:" + (app.getHttpServer().address() as AddressInfo).port + "/storefront/nudge";
  const post = (patch = {}, token = access.token) => fetch(endpoint, {
    method: "POST", body: JSON.stringify({ ...body, ...patch }),
    headers: { "content-type": "application/json", authorization: "Bearer " + token },
  });
  return { prisma, sql, calls, options, post };
}

test("authenticated storefront uses persisted cart and tone, ignores forged stage and refuses instructions", async t => {
  const { post, prisma, calls } = await setup(t);
  const result = await post({ stage: "browsing", fallback: "PRIVATE" });
  assert.equal(result.status, 201);
  assert.deepEqual(await result.json(), { message: "Vamos revisar o carrinho?", revision: 1, stage: "cart" });
  assert.equal(calls[0].agentTone, "friendly");
  assert.equal(calls[0].merchantId, merchantId);
  assert.doesNotMatch(JSON.stringify(calls), /PRIVATE|visitor|test-session/);
  assert.deepEqual(calls[0].availableOffers, []);
  for (const patch of [{ availableOffers: ["FREE"] }, { agentTone: "promo" }, { channel: "whatsapp" }]) {
    assert.equal((await post(patch)).status, 400);
  }
  await prisma.storefrontCart.updateMany({ where: { merchantId }, data: { items: [] } });
  assert.deepEqual(await (await post({ stage: "cart" })).json(), { message: "Quer comparar opções?", revision: 1, stage: "browsing" });
  assert.equal((await post()).status, 429);
  assert.equal(calls.length, 2);
});

test("missing token, foreign session, foreign shop and stale revisions produce no suggestion", async t => {
  const { post, calls } = await setup(t);
  assert.equal((await post({}, "invalid")).status, 401);
  assert.equal((await post({ conversation_id: "invalid" })).status, 403);
  assert.equal((await post({ merchant_id: "foreign" })).status, 403);
  for (const revision of [undefined, 0, 2]) assert.equal((await post({ revision })).status, 409);
  for (const revision of ["1", null, 1.5]) assert.equal((await post({ revision })).status, 400);
  assert.equal(calls.length, 0);
});

test("fixed mode and timeout revalidation read the current stage without invoking AI", async t => {
  const { post, prisma, calls, options } = await setup(t);
  assert.deepEqual(await (await post({ fallback_only: true })).json(),
    { message: "Posso ajudar você a revisar a compra?", revision: 1, stage: "cart" });
  await prisma.checkoutSetting.update({ where: { merchantId }, data: {
    interventionPolicy: { idlePolicies: { storefront: { mode: "fixed", revision: 2, text: "Deseja ajuda?" } } },
  } });
  assert.equal((await post({ fallback_only: true })).status, 409);
  assert.deepEqual(await (await post({ revision: 2 })).json(), { message: "Deseja ajuda?", revision: 2, stage: "cart" });
  assert.equal(calls.length, 0);
  assert.equal(options.attempts, 0);
});

test("payment and human handoff during generation also suppress timeout fallback", async t => {
  const { post, prisma, sql, calls, options } = await setup(t);
  options.beforeReturn = async () => { await sql.query("INSERT INTO support_tickets VALUES ('test', $1, $2, 'in_progress')", [merchantId, sessionId]); };
  assert.equal((await post()).status, 409);
  assert.equal((await post({ fallback_only: true })).status, 409);
  await sql.query("UPDATE support_tickets SET status = 'resolved'");
  const now = new Date();
  await prisma.checkoutSession.create({ data: { merchantId, sessionId: "checkout", globalUserId: "guest", conversationId: "checkout",
    cart: { cart_ref: sessionId }, createdAt: now, updatedAt: now } });
  options.beforeReturn = async () => { await sql.query("INSERT INTO payment_intents VALUES ('test', $1, 'checkout', 'approved')", [merchantId]); };
  assert.equal((await post()).status, 409);
  assert.equal((await post({ fallback_only: true })).status, 409);
  assert.equal(calls.length, 2);
});

test("manual mode, disabled rules, changed cart and changed revision invalidate the episode", async t => {
  const { post, prisma, options, calls } = await setup(t);
  const update = (data: object) => prisma.checkoutSetting.update({ where: { merchantId }, data });
  await update({ mode: "manual_only" });
  assert.equal((await post()).status, 409);
  await update({ mode: "proactive", triggerRules: [{ trigger: body.trigger, enabled: false }] });
  assert.equal((await post()).status, 409);
  assert.equal(calls.length, 0);
  await update({ triggerRules: [{ trigger: body.trigger, enabled: true }] });
  options.beforeReturn = async () => { await prisma.storefrontCart.updateMany({ where: { merchantId }, data: { items: [] } }); };
  assert.equal((await post()).status, 409);
  options.beforeReturn = async () => { await update({ interventionPolicy: { idlePolicies: { storefront: { ...ai, revision: 2 } } } }); };
  assert.equal((await post()).status, 409);
  assert.equal(calls.length, 2);
});
