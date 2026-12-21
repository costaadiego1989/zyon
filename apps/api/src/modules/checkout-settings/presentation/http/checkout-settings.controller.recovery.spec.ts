import "reflect-metadata";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import test, { type TestContext } from "node:test";
import { Module, ValidationPipe } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { checkoutSettingsEndpoints } from "../../../../../../dashboard/src/api/endpoints/checkout-settings.js";
import { EntityTagService } from "../../../../shared/http/entity-tag.service.js";
import { ProblemDetailsFilter } from "../../../../shared/http/problem-details.filter.js";
import { PRISMA_CLIENT } from "../../../../shared/persistence/persistence.module.js";
import { AGENT_RULES_REPOSITORY } from "../../../agent-rules/domain/ports/agent-rules-repository.port.js";
import { PrismaAgentRulesRepository } from "../../../agent-rules/infrastructure/prisma-agent-rules.repository.js";
import { AuthCookieService } from "../../../auth/domain/services/auth-cookie.service.js";
import { JwtService } from "../../../auth/domain/services/jwt.service.js";
import { AuthenticateMerchantApiKeyService } from "../../../integrations/application/authenticate-merchant-api-key.service.js";
import { checkoutSettingsDatabase } from "../../__tests__/checkout-settings-database.js";
import {
  GetCheckoutSettingsContextUseCase, GetCheckoutSettingsUseCase, ResetCheckoutSettingsUseCase, UpdateCheckoutSettingsUseCase,
} from "../../application/checkout-settings.use-cases.js";
import { CHECKOUT_SETTINGS_REPOSITORY } from "../../domain/ports/checkout-settings-repository.port.js";
import { PrismaCheckoutSettingsRepository } from "../../infrastructure/prisma-checkout-settings.repository.js";
import { CheckoutSettingsController, CheckoutSettingsPublicController } from "./checkout-settings.controller.js";

async function setup(t: TestContext) {
  const { prisma, sql } = await checkoutSettingsDatabase(t);
  await sql.query("ALTER TABLE merchants ADD COLUMN budget_mode_enabled boolean DEFAULT false");
  await sql.query("CREATE TABLE merchant_rules(merchant_id text PRIMARY KEY, max_discount_percent decimal)");
  const repo = new PrismaCheckoutSettingsRepository(prisma);
  const sessions = new Map<string, unknown>();
  const jwt = new JwtService(randomBytes(32).toString("hex"), 3600, {
    createSession(value: { id: string }) { sessions.set(value.id, value); return true; },
    findActiveSession(id: string) { return sessions.get(id); },
  } as never);
  const issue = (role: "owner" | "admin" | "staff" | "seller", merchantId = "store-a") =>
    jwt.issue({ userId: role, merchantId, role, email: "fixture@example.test" });
  @Module({
    controllers: [CheckoutSettingsController, CheckoutSettingsPublicController],
    providers: [
      GetCheckoutSettingsUseCase, GetCheckoutSettingsContextUseCase, ResetCheckoutSettingsUseCase,
      UpdateCheckoutSettingsUseCase, EntityTagService,
      { provide: PRISMA_CLIENT, useValue: prisma },
      { provide: AGENT_RULES_REPOSITORY, useValue: new PrismaAgentRulesRepository(prisma) },
      { provide: CHECKOUT_SETTINGS_REPOSITORY, useValue: repo },
      { provide: JwtService, useValue: jwt },
      { provide: AuthCookieService, useValue: new AuthCookieService() },
      { provide: AuthenticateMerchantApiKeyService, useValue: {
        execute: async () => ({ id: "test", environment: "test", merchantId: "store-a", scopes: ["configuration:read"] }),
      } },
    ],
  })
  class TestModule {}
  const app = await NestFactory.create(TestModule, { logger: false, abortOnError: false });
  app.setGlobalPrefix("v1");
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.useGlobalFilters(new ProblemDetailsFilter());
  await app.listen(0, "127.0.0.1");
  t.after(() => app.close());
  const endpoint = "http://127.0.0.1:" + (app.getHttpServer().address() as AddressInfo).port + "/v1/checkout-settings";
  const owner = await issue("owner");
  const auth = (token: string): Record<string, string> => token ? { authorization: "Bearer " + token } : {};
  const get = (token = owner, query = "") => fetch(endpoint + query, { headers: auth(token) });
  const put = (body: unknown, tag: string | null, token = owner, query = "") => fetch(endpoint + query, {
    method: "PUT", body: JSON.stringify(body),
    headers: { ...auth(token), "content-type": "application/json", ...(tag ? { "if-match": tag } : {}) },
  });
  return { repo, sql, prisma, endpoint, issue, owner, get, put };
}

const fixed = { channel: "storefront", expectedRevision: 0, mode: "fixed", text: "Precisa de ajuda?" } as const;
const ai = { channel: "whatsapp", expectedRevision: 0, mode: "ai", tone: "inherit" };

test("Zyon_IDL_07", async t => {
  const { get, put, repo } = await setup(t);
  const original = await get();
  assert.equal(original.status, 200);
  const first = await put({ interventionPolicy: { idleSeconds: 240 } }, original.headers.get("etag"));
  assert.equal(first.status, 200);
  const tag = first.headers.get("etag");
  for (const idleSeconds of [9, 3601, 179.5, "180", null]) {
    const response = await put({ interventionPolicy: { idleSeconds } }, tag);
    assert.equal(response.status, 400);
    assert.equal((await response.json()).code, "validation_failed");
    assert.equal((await repo.get("store-a"))?.interventionPolicy.idleSeconds, 240);
    assert.equal((await get()).headers.get("etag"), tag);
  }
  const last = await put({ interventionPolicy: { idleSeconds: 3600 } }, tag);
  assert.equal(last.status, 200);
  assert.equal((await repo.get("store-a"))?.interventionPolicy.idleSeconds, 3600);
});

test("owner and admin update only the selected channel through conditional PUT", async t => {
  const { get, put, issue, repo } = await setup(t);
  const tag = (await get()).headers.get("etag");
  const first = await put({ idlePolicy: fixed }, tag);
  assert.equal(first.status, 200);
  assert.notEqual(first.headers.get("etag"), tag);
  const next = await put({ idlePolicy: ai }, "W/" + first.headers.get("etag"), await issue("admin"));
  assert.equal(next.status, 200);
  const saved = await repo.get("store-a");
  assert.deepEqual(saved?.interventionPolicy.idlePolicies, {
    storefront: { mode: "fixed", text: fixed.text, revision: 1 },
    whatsapp: { mode: "ai", tone: "inherit", revision: 1 },
  });
  assert.equal(saved?.interventionPolicy.idleSeconds, 180);
  assert.equal((await next.json()).merchantId, "store-a");
});

test("invalid credentials, insufficient scopes and foreign merchant overrides cannot edit settings", async t => {
  const { get, put, issue, owner, repo } = await setup(t);
  const tag = (await get()).headers.get("etag");
  const foreign = await issue("owner", "store-b");
  await get(foreign);
  const a = await repo.get("store-a"), b = await repo.get("store-b");
  const body = { idlePolicy: ai };
  for (const token of ["", "invalid"]) assert.equal((await put(body, tag, token)).status, 401);
  for (const token of [await issue("seller"), await issue("staff"), "aacp_readonly"]) {
    assert.equal((await put(body, tag, token)).status, 403);
  }
  assert.equal((await put({ ...body, merchantId: "store-b" }, tag)).status, 400);
  assert.equal((await put(body, tag, owner, "?merchantId=store-b")).status, 403);
  assert.equal((await put(body, tag, foreign)).status, 412);
  assert.deepEqual(await repo.get("store-a"), a);
  assert.deepEqual(await repo.get("store-b"), b);
});

test("invalid content and missing or obsolete revisions leave the previous message intact", async t => {
  const { get, put, repo } = await setup(t);
  const tag = (await get()).headers.get("etag");
  const first = await put({ idlePolicy: fixed }, tag);
  assert.equal(first.status, 200);
  const previous = await repo.get("store-a");
  const fresh = first.headers.get("etag");
  const body = { idlePolicy: { ...fixed, expectedRevision: 1, text: "Novo texto" } };
  assert.equal((await put(body, null)).status, 428);
  assert.equal((await put(body, tag)).status, 412);
  assert.equal((await put({ idlePolicy: fixed }, fresh)).status, 412);
  for (const text of ["   ", "x".repeat(301)]) {
    assert.equal((await put({ idlePolicy: { ...body.idlePolicy, text } }, fresh)).status, 400);
  }
  assert.deepEqual(await repo.get("store-a"), previous);
});

test("admin GET shows both legacy channels and the inherited merchant identity without enrolling either channel", async t => {
  const { prisma, repo, get } = await setup(t);
  const rule = { merchantId: "store-a", scope: "merchant_default", agentId: "default",
    identity: { tone: "technical", persona: "Especialista", privateNote: "não divulgar" },
    capabilities: {}, guardrails: {}, checkoutSettings: {} };
  await prisma.agentRule.createMany({ data: [
    { ...rule, scope: "user_agent", agentId: "agt_main", identity: { tone: "friendly" } },
    rule,
    { ...rule, merchantId: "store-b", identity: { tone: "premium" } },
  ] });
  const response = await get();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const body = await response.json();
  assert.deepEqual(body.idle, {
    storefront: { mode: "legacy", revision: 0 }, whatsapp: { mode: "legacy", revision: 0 },
    agent: { tone: "technical", persona: "Especialista" },
  });
  assert.equal((await repo.get("store-a"))?.interventionPolicy.idlePolicies, undefined);
  assert.equal(JSON.stringify(body).includes("não divulgar"), false);
});

test("conditional saves and reloads return the same current revisions and independent modes", async t => {
  const { get, put } = await setup(t);
  const first = await put({ idlePolicy: ai }, (await get()).headers.get("etag"));
  const second = await put({ idlePolicy: fixed }, first.headers.get("etag"));
  const latest = await put({ idlePolicy: { ...ai, tone: "custom", customTone: "Acolhedor", expectedRevision: 1 } },
    second.headers.get("etag"));
  assert.equal(latest.status, 200);
  const fresh = await get();
  assert.equal(fresh.headers.get("etag"), latest.headers.get("etag"));
  const loaded = await fresh.json();
  assert.deepEqual(loaded, await latest.json());
  assert.deepEqual(loaded.idle, {
    storefront: { mode: "fixed", text: fixed.text, revision: 1 },
    whatsapp: { mode: "ai", tone: "custom", customTone: "Acolhedor", revision: 2 },
    agent: {},
  });
  assert.equal(loaded.interventionPolicy.idlePolicies, undefined);
});

test("read access is scoped to the authenticated merchant and an invalid session returns no settings", async t => {
  const { get, issue, owner, put } = await setup(t);
  const first = await put({ idlePolicy: fixed }, (await get()).headers.get("etag"));
  assert.equal(first.status, 200);
  for (const token of ["", "invalid"]) assert.equal((await get(token)).status, 401);
  assert.equal((await get(await issue("staff"))).status, 403);
  assert.equal((await get(owner, "?merchantId=store-b")).status, 403);
  const other = await get(await issue("owner", "store-b"));
  assert.equal(other.status, 200);
  const result = await other.json();
  assert.deepEqual(result.idle.storefront, { mode: "legacy", revision: 0 });
  assert.equal(JSON.stringify(result).includes(fixed.text), false);
});

async function widgetFixture(t: TestContext) {
  const fixture = await setup(t);
  const { endpoint, get, put, prisma } = fixture;
  await prisma.agentRule.create({ data: {
    merchantId: "store-a", scope: "merchant_default", agentId: "default",
    identity: { persona: "private-agent", tone: "technical", email: "agent@example.test" },
    capabilities: {}, guardrails: {}, checkoutSettings: {},
  } });
  const initial = await get();
  const triggerRules = (await initial.json()).triggerRules;
  const rule = triggerRules.find((item: { trigger: string }) => item.trigger === "idle_30_seconds");
  Object.assign(rule, { message: "old-idle", couponCode: "obsolete" });
  const first = await put({ triggerRules, idlePolicy: { ...fixed, channel: "whatsapp", text: "private-whatsapp" } },
    initial.headers.get("etag"));
  assert.equal(first.status, 200);
  const widget = (query = "?merchantId=store-a") => fetch(endpoint + "/widget-config" + query);
  return { ...fixture, widget, tag: first.headers.get("etag"), triggerRules };
}

test("widget exposes the effective fixed text and never appends an old coupon or the other channel's data", async t => {
  const { put, widget, tag } = await widgetFixture(t);
  const saved = await put({ idlePolicy: fixed }, tag);
  assert.equal(saved.status, 200);
  const response = await widget();
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body.idlePolicy, { mode: "fixed", revision: 1, text: fixed.text });
  assert.deepEqual(body.triggerMessages.idle_30_seconds, { message: fixed.text });
  assert.equal(body.idleSeconds, 180);
  assert.doesNotMatch(JSON.stringify(body), /private-whatsapp|private-agent|agent@example|old-idle|obsolete|technical/);
});

test("contextual widget returns only public mode and revision, suppressing the legacy message and private instructions", async t => {
  const { put, widget, tag } = await widgetFixture(t);
  const saved = await put({ idlePolicy: { ...ai, channel: "storefront", tone: "custom", customTone: "private-style" } }, tag);
  assert.equal(saved.status, 200);
  const body = await (await widget()).json();
  assert.deepEqual(body.idlePolicy, { mode: "ai", revision: 1 });
  assert.equal(body.triggerMessages.idle_30_seconds, undefined);
  assert.doesNotMatch(JSON.stringify(body), /private-|old-idle|obsolete|agent@example|technical|customTone|whatsapp/);
});

test("widget preserves the legacy trigger and rejects missing, ambiguous and non-storefront requests", async t => {
  const { widget } = await widgetFixture(t);
  const body = await (await widget()).json();
  assert.deepEqual(body.idlePolicy, { mode: "legacy", revision: 0 });
  assert.deepEqual(body.triggerMessages.idle_30_seconds, { message: "old-idle", couponCode: "obsolete" });
  for (const query of ["", "?merchantId=", "?merchantId=store-a&merchantId=store-b", "?merchantId=store-a&channel=whatsapp"]) {
    const response = await widget(query);
    assert.equal(response.status, 400);
    assert.doesNotMatch(await response.text(), /private-|old-idle/);
  }
  const other = await widget("?merchantId=store-b");
  assert.equal(other.status, 200);
  assert.doesNotMatch(await other.text(), /private-|old-idle/);
});

test("a disabled trigger publishes no fixed message", async t => {
  const { put, widget, tag, triggerRules } = await widgetFixture(t);
  triggerRules.find((item: { trigger: string }) => item.trigger === "idle_30_seconds").enabled = false;
  assert.equal((await put({ idlePolicy: fixed, triggerRules }, tag)).status, 200);
  const body = await (await widget()).json();
  assert.equal(body.enabledTriggers.includes("idle_30_seconds"), false);
  assert.equal(body.triggerMessages.idle_30_seconds, undefined);
  assert.equal(JSON.stringify(body).includes(fixed.text), false);
});

test("the real dashboard client round trips both channels and keeps a conflicting draft against the live HTTP contract", async t => {
  const { endpoint, owner, repo } = await setup(t);
  const api = checkoutSettingsEndpoints(new URL(endpoint).origin, (input, init) => {
    const headers = new Headers(init?.headers);
    headers.set("authorization", "Bearer " + owner);
    return fetch(input, { ...init, headers });
  });
  const first = await api.getCheckoutSettings();
  const saved = await api.patchCheckoutSettings({ idlePolicy: fixed }, first.etag);
  const draft = { idlePolicy: { channel: "whatsapp", expectedRevision: 0, mode: "ai", tone: "inherit" } } as const;
  await assert.rejects(api.patchCheckoutSettings(draft, first.etag), { status: 412 });
  assert.equal((await repo.get("store-a"))?.interventionPolicy.idlePolicies?.whatsapp, undefined);
  const next = await api.patchCheckoutSettings(draft, saved.etag);
  assert.deepEqual(next.idle?.storefront, { mode: "fixed", text: fixed.text, revision: 1 });
  assert.deepEqual(next.idle?.whatsapp, { mode: "ai", tone: "inherit", revision: 1 });
  assert.deepEqual(await api.getCheckoutSettings(), next);
});
