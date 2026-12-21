import "reflect-metadata";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import test, { type TestContext } from "node:test";
import { Module, ValidationPipe } from "@nestjs/common";
import { APP_GUARD, NestFactory } from "@nestjs/core";
import {
  generateRecoveryStep, getRecoveryTemplates, restoreRecoveryStep, saveRecoveryStep,
} from "../../../../../../dashboard/src/api/endpoints/cart-recovery-templates.js";
import { RateLimitGuard } from "../../../../shared/http/rate-limit.guard.js";
import { DistributedRateLimitStore } from "../../../../shared/http/rate-limit.store.js";
import { ProblemDetailsFilter } from "../../../../shared/http/problem-details.filter.js";
import { AuthCookieService } from "../../../auth/domain/services/auth-cookie.service.js";
import { JwtService } from "../../../auth/domain/services/jwt.service.js";
import type { WhatsAppConfigRepository } from "../../../whatsapp-channel/domain/ports/whatsapp-config-repository.port.js";
import { RecoveryTemplateLifecycleUseCase } from "../../../whatsapp-templates/application/use-cases/recovery-template-lifecycle.use-case.js";
import type { TemplateSubmissionStatus } from "../../../whatsapp-templates/domain/ports/template-submission.port.js";
import { PrismaRecoveryTemplateLifecycleRepository } from "../../../whatsapp-templates/infrastructure/repositories/prisma-recovery-template-lifecycle.repository.js";
import { recoveryDatabase } from "../../__tests__/recovery-database.js";
import { GenerateRecoveryTemplatesUseCase } from "../../application/use-cases/generate-recovery-templates.use-case.js";
import { RecoveryTemplatesController } from "./recovery-templates.controller.js";

const whatsapp = { step: 1, channel: "whatsapp", expectedRevision: 0, tone: "friendly", body: "Confira {{link}} aqui." } as const;
const email = { step: 1, channel: "email", expectedRevision: 0, tone: "direct", subject: "Seu carrinho", body: "Visite {{link}}" } as const;
const privateFields = /merchantId|claimToken|wabaId|authorId|contentSid|contentHash|metaBody|variableMap|store-b|secret-/;

const draftRequest = {
  step: 1, tones: { email: { expectedRevision: 0, tone: "custom", customTone: "Tom leve" },
    whatsapp: { expectedRevision: 0, tone: "technical" } },
} as const;
const draft = {
  email: { subject: "Reveja seu pedido na {{storeName}}", body: "Oi {{buyerName}}. Visite a {{storeName}} em {{link}}." },
  whatsapp: { body: "Olá {{buyerName}}. A {{storeName}} convida a revisar {{link}} aqui." },
};

async function setup(t: TestContext) {
  const { prisma } = await recoveryDatabase(t);
  const repo = new PrismaRecoveryTemplateLifecycleRepository(prisma);
  const sessions = new Map<string, unknown>();
  const jwt = new JwtService(randomBytes(32).toString("hex"), 3600, {
    createSession(value: { id: string }) { sessions.set(value.id, value); return true; },
    findActiveSession(id: string) { return sessions.get(id); },
  } as never);
  const issue = (role: "owner" | "admin" | "staff" | "seller", merchantId = "store-a") =>
    jwt.issue({ userId: role, merchantId, role, email: "fixture@example.test" });
  const state = { account: "123456789", status: "submitted" as TemplateSubmissionStatus["status"], submissions: 0 };
  const configs = { async findByMerchantId(merchantId: string) {
    return { id: "cfg", merchantId, enabled: true, status: "ACTIVE", provider: "META_CLOUD",
      credentials: { accessToken: "secret-token", wabaId: state.account, phoneNumberId: "987654321" } };
  } } as unknown as WhatsAppConfigRepository;
  const lifecycle = new RecoveryTemplateLifecycleUseCase(repo, {
    async createAndSubmit() { return { contentSid: "secret-id-" + ++state.submissions, status: state.status }; },
    async syncStatus(_, contentSid) { return { contentSid, status: state.status }; },
  }, configs);
  const prompts: string[] = [];
  const generator = new GenerateRecoveryTemplatesUseCase({
    async complete() { throw new Error("unexpected_unstructured"); },
    async completeStructured(request) {
      const input = request.messages[1].content;
      const review = request.purpose === "semantic_review";
      if (!review) prompts.push(input);
      const result = review ? { reviewId: JSON.parse(input).reviewId, verdict: "ALLOW", confidence: 1, reason: "SUPPORTED", claims: [] } : draft;
      return { content: JSON.stringify({ schemaVersion: 1, ...result }), finishReason: "stop", usageKnown: true,
        usage: { promptTokens: 20, completionTokens: 8, totalTokens: 28 } };
    },
  }, { async getProfile() { return { name: "Fixture" }; } } as never, lifecycle);
  @Module({
    controllers: [RecoveryTemplatesController],
    providers: [
      { provide: RecoveryTemplateLifecycleUseCase, useValue: lifecycle },
      { provide: GenerateRecoveryTemplatesUseCase, useValue: generator },
      { provide: DistributedRateLimitStore, useFactory: () => new DistributedRateLimitStore({
        production: false, ipMax: 600, tenantMax: 60, windowMs: 60_000,
      }) },
      { provide: APP_GUARD, useClass: RateLimitGuard },
      { provide: JwtService, useValue: jwt },
      { provide: AuthCookieService, useValue: new AuthCookieService() },
    ],
  })
  class TestModule {}
  const app = await NestFactory.create(TestModule, { logger: false, abortOnError: false });
  app.setGlobalPrefix("v1");
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.useGlobalFilters(new ProblemDetailsFilter());
  await app.listen(0, "127.0.0.1");
  t.after(() => app.close());
  const origin = "http://127.0.0.1:" + (app.getHttpServer().address() as AddressInfo).port;
  const owner = await issue("owner");
  const request = (method: string, body?: unknown, token = owner, suffix = "") => fetch(origin + "/v1/cart-recovery/templates" + suffix, {
    method, body: JSON.stringify(body),
    headers: { ...(token ? { authorization: "Bearer " + token } : {}), "content-type": "application/json" },
  });
  const generate = (input: unknown, token = owner) => request("POST", input, token, "/generate");
  return { prisma, lifecycle, state, issue, request, owner, origin, prompts, generate };
}

test("GET keeps the shared copy and identifies legacy defaults for every unedited step without creating versions", async t => {
  const { request, issue, prisma, lifecycle } = await setup(t);
  await lifecycle.save("store-a", { email, whatsapp: { body: whatsapp.body, revision: 1 } });
  const response = await request("GET", undefined, await issue("admin"));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const data = await response.json();
  assert.deepEqual(data.email, { subject: email.subject, body: email.body });
  assert.equal(data.whatsapp.body, whatsapp.body);
  assert.equal(data.whatsapp.revision, 2);
  assert.equal(data.effectiveChannel, "email");
  const legacy = { revision: 0, source: "legacy", active: null, candidate: null, history: [] };
  assert.deepEqual(data.steps, [0, 1, 2].map(step => ({ step, email: legacy, whatsapp: legacy })));
  assert.equal(await prisma.recoveryTemplateVersion.count(), 0);
});

test("GET separates active and candidate from the same snapshot, ordered history and account validity", async t => {
  const { request, prisma, lifecycle, state } = await setup(t);
  state.status = "approved";
  const first = await lifecycle.saveStep("store-a", "secret-author", whatsapp);
  state.status = "submitted";
  const next = await lifecycle.saveStep("store-a", "secret-editor", {
    ...whatsapp, expectedRevision: 1, tone: "custom", customTone: "Tom suave", body: "Novo {{link}} aqui.",
  });
  await prisma.recoveryTemplateVersion.update({ where: { id: next.id }, data: { claimToken: "secret-ticket" } });
  const mail = await lifecycle.saveStep("store-a", "secret-author", email);
  await lifecycle.saveStep("store-b", "secret-author", { ...email, body: "store-b {{link}}" });
  const data = await (await request("GET")).json();
  assert.doesNotMatch(JSON.stringify(data), privateFields);
  assert.equal(data.steps[0].email.source, "legacy");
  assert.equal(data.steps[2].whatsapp.source, "legacy");
  const step = data.steps[1];
  assert.equal(step.whatsapp.revision, 2);
  assert.equal(step.whatsapp.source, "step");
  assert.equal(step.whatsapp.active.id, first.id);
  assert.equal(step.whatsapp.active.status, "approved");
  assert.equal(step.whatsapp.active.body, first.body);
  assert.deepEqual(step.whatsapp.candidate, {
    id: next.id, step: 1, channel: "whatsapp", revision: 2, tone: "custom", customTone: "Tom suave",
    body: next.body, subject: null, status: "submitted", reason: null, createdAt: next.createdAt.toISOString(),
  });
  assert.deepEqual(step.whatsapp.history, [step.whatsapp.candidate, step.whatsapp.active]);
  assert.equal(step.email.active.id, mail.id);
  assert.equal(step.email.active.subject, email.subject);
  assert.equal(step.email.candidate, null);
  state.account = "88888888";
  const changed = (await (await request("GET")).json()).steps[1];
  assert.equal(changed.whatsapp.active, null);
  assert.equal(changed.whatsapp.candidate.status, "disabled");
  assert.equal(changed.whatsapp.candidate.reason, "template_account_mismatch");
  assert.equal(changed.email.active.id, mail.id);
});

test("GET refuses foreign scope, invalid sessions and unauthorized roles before initializing templates", async t => {
  const { request, issue, owner, prisma } = await setup(t);
  for (const token of ["", "invalid"]) assert.equal((await request("GET", undefined, token)).status, 401);
  for (const role of ["staff", "seller"] as const) {
    assert.equal((await request("GET", undefined, await issue(role))).status, 403);
  }
  assert.equal((await request("GET", undefined, owner, "?merchantId=store-b")).status, 403);
  assert.equal(await prisma.postSaleMessageTemplate.count(), 0);
});

test("PUT saves one channel and reports Meta analysis independently of an invalid sibling draft", async t => {
  const { request, issue, prisma, state } = await setup(t);
  const saved = await request("PUT", whatsapp, await issue("admin"));
  assert.equal(saved.status, 200);
  const version = await saved.json();
  assert.doesNotMatch(JSON.stringify(version), privateFields);
  assert.deepEqual({ step: version.step, channel: version.channel, revision: version.revision, status: version.status },
    { step: 1, channel: "whatsapp", revision: 1, status: "submitted" });
  assert.equal((await prisma.recoveryTemplateVersion.findUniqueOrThrow({ where: { id: version.id } })).authorId, "admin");
  const invalid = await request("PUT", { ...email, body: "Link ausente" });
  assert.equal(invalid.status, 400);
  assert.equal((await invalid.json()).code, "recovery_link_required");
  const data = await (await request("GET")).json();
  assert.deepEqual(data.steps[1].whatsapp.candidate, version);
  assert.equal(data.steps[1].email.revision, 0);
  assert.equal(data.steps[2].whatsapp.revision, 0);
  assert.equal(state.submissions, 1);
});

test("PUT preserves the latest email revision when an outdated editor saves and never submits email", async t => {
  const { request, prisma, state } = await setup(t);
  const original = { ...email, step: 0, tone: "custom", customTone: "Fale com calma" };
  const first = await request("PUT", original);
  assert.equal(first.status, 200);
  const conflict = await request("PUT", { ...original, body: "Outro {{link}}" });
  assert.equal(conflict.status, 409);
  assert.equal((await conflict.json()).code, "template_revision_conflict");
  const { steps } = await (await request("GET")).json();
  assert.deepEqual(steps[0].email.active, await first.json());
  assert.equal(steps[0].email.active.customTone, original.customTone);
  assert.equal(steps[0].email.active.body, email.body);
  assert.equal(steps[0].email.active.status, "active");
  assert.equal(steps[0].whatsapp.revision, 0);
  assert.equal(await prisma.recoveryTemplateVersion.count(), 1);
  assert.equal(state.submissions, 0);
});

test("PUT rejects malformed, unauthorized and ambiguous step writes before affecting legacy or history", async t => {
  const { request, issue, owner, prisma, state } = await setup(t);
  assert.equal((await request("PUT", whatsapp, "")).status, 401);
  assert.equal((await request("PUT", whatsapp, await issue("seller"))).status, 403);
  assert.equal((await request("PUT", whatsapp, owner, "?mid=store-b")).status, 403);
  assert.equal((await request("PUT", { ...whatsapp, merchantId: "store-b" })).status, 403);
  for (const patch of [
    { step: 3 }, { step: "1" }, { step: null }, { step: undefined }, { channel: "sms" },
    { expectedRevision: -1 }, { expectedRevision: "0" }, { tone: "wrong" }, { tone: "custom" },
    { status: "approved" }, { authorId: "admin" }, { body: "{{link}} {{coupon}}" },
    { email, whatsapp: { body: whatsapp.body, revision: 1 } },
  ]) {
    assert.equal((await request("PUT", { ...whatsapp, ...patch })).status, 400);
  }
  assert.equal(await prisma.recoveryTemplateVersion.count(), 0);
  assert.equal(await prisma.postSaleMessageTemplate.count(), 0);
  assert.equal(state.submissions, 0);
});

test("legacy PUT updates only the shared pair, never the existing last reminder", async t => {
  const { request, lifecycle, prisma } = await setup(t);
  const reminder = await lifecycle.saveStep("store-a", "owner", { ...email, step: 2 });
  const legacy = { email: { subject: "Legado", body: "Compartilhado {{link}}" }, whatsapp: { body: whatsapp.body, revision: 1 } };
  const response = await request("PUT", legacy);
  assert.equal(response.status, 200);
  const data = await (await request("GET")).json();
  assert.deepEqual(data.email, legacy.email);
  assert.equal(data.whatsapp.revision, 2);
  assert.equal(data.steps[2].email.active.id, reminder.id);
  assert.equal(await prisma.recoveryTemplateVersion.count(), 1);
});

test("POST generate allows three previews and blocks the fourth before consuming another generation", async t => {
  const { generate, state, prompts, prisma } = await setup(t);
  const responses = [];
  for (const step of [0, 1, 2]) responses.push(await generate({ ...draftRequest, step }));
  const blocked = await generate(draftRequest);
  assert.equal(blocked.status, 429);
  assert.equal((await blocked.json()).code, "rate_limited");
  assert.equal(blocked.headers.get("x-ratelimit-limit"), "3");
  const retryAfter = Number(blocked.headers.get("retry-after"));
  assert.ok(retryAfter >= 1 && retryAfter <= 60);
  assert.equal(prompts.length, 3);
  for (const [step, response] of responses.entries()) {
    assert.equal(response.status, 201);
    assert.deepEqual(await response.json(), { source: "ai", step, ...draft });
    const prompt = JSON.parse(prompts[step]);
    assert.equal(prompt.step, step);
    assert.deepEqual(prompt.tones, { email: "Tom leve", whatsapp: "technical" });
  }
  assert.equal(state.submissions, 0);
  assert.equal(await prisma.recoveryTemplateVersion.count(), 0);
  assert.equal(await prisma.postSaleMessageTemplate.count(), 0);
  assert.equal(await prisma.recoveryAttempt.count(), 0);
});

test("POST generate rejects stale and invalid step or tone without using the model", async t => {
  const { generate, lifecycle, prompts } = await setup(t);
  assert.equal((await generate({ ...draftRequest, step: "1" })).status, 400);
  const invalid = { ...draftRequest.tones.email, tone: "not_a_tone" };
  assert.equal((await generate({ ...draftRequest, tones: { ...draftRequest.tones, email: invalid } })).status, 400);
  await lifecycle.saveStep("store-a", "editor", email);
  const response = await generate(draftRequest);
  assert.equal(response.status, 409);
  assert.equal((await response.json()).code, "template_revision_conflict");
  assert.deepEqual(prompts, []);
});

test("POST generate rejects invalid sessions, foreign scopes and insufficient permissions", async t => {
  const { generate, issue, prompts } = await setup(t);
  assert.equal((await generate(draftRequest, "")).status, 401);
  assert.equal((await generate(draftRequest, await issue("staff"))).status, 403);
  assert.equal((await generate({ ...draftRequest, merchantId: "store-b" })).status, 403);
  assert.deepEqual(prompts, []);
});

test("only an empty generation request uses the legacy contract, partial scopes and contact fields fail closed", async t => {
  const { generate, prompts } = await setup(t);
  assert.deepEqual(await (await generate({})).json(), { source: "ai", ...draft });
  assert.equal((await generate({ step: 1 })).status, 400);
  const tones = { ...draftRequest.tones, email: { ...draftRequest.tones.email, contact: "private" } };
  assert.equal((await generate({ step: 1, tones })).status, 400);
  assert.equal(prompts.length, 1);
  assert.equal(JSON.parse(prompts[0]).step, undefined);
});

test("Zyon_MSG_01", async t => {
  const { request, prisma, issue, lifecycle, state } = await setup(t);
  const local = await lifecycle.saveStep("store-a", "owner", email);
  const foreign = await lifecycle.saveStep("store-b", "owner", { ...email, body: "store-b {{link}}" });
  const before = await prisma.recoveryTemplateVersion.findMany({ orderBy: { id: "asc" } });
  const selections = await prisma.recoveryTemplateSelection.findMany({ orderBy: { merchantId: "asc" } });
  const restore = { step: 1, channel: "email", versionId: local.id, expectedRevision: 1 };
  const denied = await request("POST", { ...restore, versionId: foreign.id }, await issue("admin"), "/restore");
  assert.equal(denied.status, 400);
  assert.equal((await denied.json()).code, "approved_version_not_found");
  const other = await issue("owner", "store-b");
  assert.equal((await request("POST", restore, other, "/restore")).status, 400);
  assert.equal((await request("POST", { ...restore, merchantId: "store-a" }, other, "/restore")).status, 403);
  assert.equal((await request("PUT", { ...email, expectedRevision: 1, merchantId: "store-a" }, other)).status, 403);
  assert.equal((await request("POST", restore, "", "/restore")).status, 401);
  for (const role of ["seller", "staff"] as const) {
    const token = await issue(role);
    assert.equal((await request("PUT", { ...email, expectedRevision: 1, body: "Troca {{link}}" }, token)).status, 403);
    assert.equal((await request("POST", restore, token, "/restore")).status, 403);
    assert.equal((await request("POST", { ...restore, versionId: foreign.id }, token, "/restore")).status, 403);
  }
  assert.deepEqual(await prisma.recoveryTemplateVersion.findMany({ orderBy: { id: "asc" } }), before);
  assert.deepEqual(await prisma.recoveryTemplateSelection.findMany({ orderBy: { merchantId: "asc" } }), selections);
  assert.equal(await prisma.postSaleMessageTemplate.count(), 0);
  assert.equal(state.submissions, 0);
});

test("POST restore revalidates an approved version, publishes the next revision and records the logged-in author", async t => {
  const { lifecycle, issue, request, state, prisma } = await setup(t);
  state.status = "approved";
  const first = await lifecycle.saveStep("store-a", "owner", whatsapp);
  state.status = "submitted";
  await lifecycle.saveStep("store-a", "owner", { ...whatsapp, body: "Nova {{link}} aqui.", expectedRevision: 1 });
  const restore = { step: 1, channel: "whatsapp", versionId: first.id, expectedRevision: 2 };
  const admin = await issue("admin");
  state.status = "paused";
  const paused = await request("POST", restore, admin, "/restore");
  assert.equal(paused.status, 400);
  assert.equal((await paused.json()).code, "previous_template_not_approved");
  state.status = "approved";
  const result = await request("POST", restore, admin, "/restore");
  assert.equal(result.status, 201);
  const version = await result.json();
  assert.doesNotMatch(JSON.stringify(version), privateFields);
  assert.equal(version.revision, 3);
  assert.notEqual(version.id, first.id);
  assert.equal(version.body, first.body);
  assert.equal(version.status, "approved");
  const data = await (await request("GET")).json();
  assert.deepEqual(data.steps[1].whatsapp.active, version);
  assert.equal(data.steps[1].whatsapp.candidate, null);
  assert.equal(data.steps[1].whatsapp.history.length, 3);
  assert.equal((await prisma.recoveryTemplateVersion.findUniqueOrThrow({ where: { id: version.id } })).authorId, "admin");
  assert.equal((await request("POST", restore, admin, "/restore")).status, 409);
  assert.equal(state.submissions, 2);
});

test("POST restore rejects a different step, channel, account, invalid revision or mixed legacy request", async t => {
  const { lifecycle, request, state, prisma, owner } = await setup(t);
  state.status = "approved";
  const first = await lifecycle.saveStep("store-a", "owner", whatsapp);
  const input = { step: 1, channel: "whatsapp", versionId: first.id, expectedRevision: 1 };
  for (const patch of [
    { step: 2 }, { channel: "email" }, { expectedRevision: "1" }, { channel: undefined },
    { step: "1" }, { versionId: "" }, { revision: 1 }, { status: "approved" }, { authorId: "admin" },
  ]) {
    assert.equal((await request("POST", { ...input, ...patch }, owner, "/restore")).status, 400);
  }
  state.account = "77777777";
  const response = await request("POST", input, owner, "/restore");
  assert.equal(response.status, 400);
  assert.equal((await response.json()).code, "template_account_mismatch");
  assert.equal(await prisma.postSaleMessageTemplate.count(), 0);
  assert.equal(await prisma.recoveryTemplateVersion.count(), 1);
  assert.equal((await prisma.recoveryTemplateSelection.findFirstOrThrow()).activeRevision, 1);
});

test("legacy POST restore still restores only the shared model", async t => {
  const { lifecycle, request, owner, state, prisma } = await setup(t);
  const first = await lifecycle.get("store-a");
  const step = await lifecycle.saveStep("store-a", "owner", email);
  state.status = "approved";
  await prisma.postSaleMessageTemplate.updateMany({ where: { channel: "whatsapp" }, data: {
    metaStatus: "approved", twilioContentSid: "secret-shared", metaWabaId: state.account, metaLastCheckedAt: new Date(),
  } });
  await lifecycle.save("store-a", { email, whatsapp: { body: whatsapp.body, revision: 1 } });
  const response = await request("POST", { revision: 1, expectedRevision: 2 }, owner, "/restore");
  assert.equal(response.status, 201);
  const restored = await response.json();
  assert.equal(restored.whatsapp.revision, 3);
  assert.equal(restored.whatsapp.body, first.whatsapp.body);
  assert.deepEqual(await prisma.recoveryTemplateVersion.findMany(), [step]);
});

test("dashboard client round-trips a partial save, retry, generation and restore against the authenticated HTTP routes", async t => {
  const { origin, owner, prisma, state } = await setup(t);
  const session: typeof fetch = (input, init) => {
    const headers = new Headers(init?.headers);
    headers.set("Authorization", "Bearer " + owner);
    return fetch(input, { ...init, headers });
  };
  const read = () => getRecoveryTemplates(origin, session);
  assert.equal((await read()).steps?.[1]?.email.revision, 0);
  assert.deepEqual(await generateRecoveryStep(origin, 1, draftRequest.tones, session), { step: 1, source: "ai", ...draft });
  assert.equal(await prisma.recoveryTemplateVersion.count(), 0);
  const partial = await saveRecoveryStep(origin, 1, { email: { ...email, body: "Sem link" }, whatsapp }, session);
  assert.equal(partial.whatsapp?.ok, true);
  assert.equal(partial.whatsapp.version.status, "submitted");
  assert.equal(partial.email?.ok, false);
  assert.match(String((partial.email.error as { responseBody: string }).responseBody), /recovery_link_required/);
  const retry = await saveRecoveryStep(origin, 1, { email }, session);
  assert.equal(retry.email?.ok, true);
  const first = retry.email.version;
  const second = await saveRecoveryStep(origin, 1, { email: { ...email, subject: "Outra versão", expectedRevision: 1 } }, session);
  assert.equal(second.email?.ok, true);
  const restored = await restoreRecoveryStep(origin, { step: 1, channel: "email", versionId: first.id, expectedRevision: 2 }, session);
  assert.equal(restored.revision, 3);
  assert.equal(restored.subject, email.subject);
  const loaded = await read();
  assert.deepEqual(loaded.steps?.[1]?.email.active, restored);
  assert.deepEqual(loaded.steps?.[1]?.whatsapp.candidate, partial.whatsapp.version);
  assert.equal(loaded.steps?.[2]?.email.source, "legacy");
  assert.equal(state.submissions, 1);
});
