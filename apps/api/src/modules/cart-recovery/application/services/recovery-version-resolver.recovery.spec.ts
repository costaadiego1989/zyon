import test from "node:test";
import assert from "node:assert/strict";
import { dispatchFixture } from "../../__tests__/recovery-dispatch.js";
import { RecoveryTemplateLifecycleUseCase } from "../../../whatsapp-templates/application/use-cases/recovery-template-lifecycle.use-case.js";

test("Zyon_TPL_11", async t => {
  const { repo, account, checks, statuses, resolver, save, prisma, meta, configs } = await dispatchFixture(t);
  await save(0, 1);
  for (const revision of [1, 2, 3]) await save(1, revision);
  await save(1, 4, "whatsapp", false);
  const resolve = () => resolver.resolve("store-a", 1, "whatsapp", account.wabaId);
  assert.equal((await resolve()).template?.twilioContentSid, "step_1_v3");
  statuses.set("step_1_v3", "paused");
  assert.equal((await resolve()).template?.twilioContentSid, "step_1_v2");
  assert.deepEqual(checks.map(c => c[1]), ["step_1_v3", "step_1_v3", "step_1_v2"]);
  assert.deepEqual(checks.at(-1), ["store-a", "step_1_v2", { fresh: true, wabaId: account.wabaId,
    language: "pt_BR", category: "MARKETING", body: "Etapa 1 v2 para {{1}} em {{2}}" }]);
  const view = await new RecoveryTemplateLifecycleUseCase(repo, meta, configs).get("store-a");
  assert.equal(view.steps![1].whatsapp.active?.revision, 2);
  assert.equal(view.steps![1].whatsapp.candidate?.revision, 4);
  await prisma.postSaleMessageTemplate.updateMany({ where: { merchantId: "store-a", channel: "whatsapp" },
    data: { metaWabaId: account.wabaId, metaStatus: "approved", twilioContentSid: "shared",
      body: "Loja {{link}}", metaTemplateBody: "Loja {{1}}", metaVariableMap: { "1": "link" } } });
  statuses.set("step_1_v2", "rejected");
  statuses.set("step_1_v1", "disabled");
  const fallback = await resolve();
  assert.equal(fallback.template?.twilioContentSid, "shared");
  assert.equal(fallback.source, "legacy");
  assert.equal(checks.at(-1)?.[2]?.fresh, true);
  assert.equal(checks.at(-1)?.[2]?.wabaId, account.wabaId);
});

test("Zyon_TPL_12", async t => {
  const { account, resolver, save, prisma } = await dispatchFixture(t);
  await save(2, 1);
  const resolve = () => resolver.resolve("store-a", 2, "whatsapp", account.wabaId);
  assert.equal((await resolve()).template?.metaRevision, 1);
  await save(2, 2);
  const result = await resolve();
  assert.equal(result.source, "step");
  assert.equal(result.template?.twilioContentSid, "step_2_v2");
  assert.equal(result.template?.metaRevision, 2);
  assert.equal(await prisma.recoveryAttempt.count(), 0);
});

test("an unavailable template or another account can only suggest email", async t => {
  const { account, resolver, save, checks, statuses } = await dispatchFixture(t);
  await save(0, 1);
  await save(0, 1, "email");
  const other = await resolver.resolve("store-a", 0, "whatsapp", "999999999");
  assert.equal(other.template, null);
  assert.equal(other.reason, "approved_template_unavailable");
  assert.equal(other.allowEmail, true);
  assert.equal(checks.length, 0);
  statuses.set("step_0_v1", "unknown");
  assert.equal((await resolver.resolve("store-a", 0, "whatsapp", account.wabaId)).template, null);
  assert.equal((await resolver.resolve("store-a", 0, "email")).template?.body, "Etapa 0 v1 para {{buyerName}} em {{link}}");
  assert.equal((await resolver.resolve("store-b", 0, "email")).template, null);
  assert.equal((await resolver.resolve("store-a", 3, "email")).reason, "invalid_recovery_step");
});
