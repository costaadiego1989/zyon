import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { recoveryDatabase } from "../../../cart-recovery/__tests__/recovery-database.js";
import type { WhatsAppConfigRepository } from "../../../whatsapp-channel/domain/ports/whatsapp-config-repository.port.js";
import { PrismaRecoveryTemplateLifecycleRepository } from "../../infrastructure/repositories/prisma-recovery-template-lifecycle.repository.js";
import { MetaCloudTemplateAdapter } from "../../infrastructure/adapters/meta-cloud-template.adapter.js";
import { RecoveryTemplateLifecycleUseCase } from "./recovery-template-lifecycle.use-case.js";

const draft = { step: 1, channel: "whatsapp", expectedRevision: 0, tone: "friendly", body: "Olá {{buyerName}}. Retome {{link}} aqui." } as const;
const later = (minutes: number) => new Date(Date.now() + minutes * 60_000);

async function fixture(t: TestContext) {
  const { prisma, sql } = await recoveryDatabase(t);
  await sql.query("CREATE TABLE whatsapp_channel_configs(id text PRIMARY KEY, merchant_id text, status text, enabled boolean, provider text)");
  const repo = new PrismaRecoveryTemplateLifecycleRepository(prisma);
  const state = { account: "123456789", status: "PENDING", fail: false, reads: 0, switchOnRead: 0 };
  const configs = { async findByMerchantId(merchantId: string) {
    if (++state.reads === state.switchOnRead) state.account = "99999999";
    return { id: "cfg", merchantId, enabled: true, status: "ACTIVE", provider: "META_CLOUD",
      credentials: { accessToken: "fixture", wabaId: state.account, phoneNumberId: "987654321" } };
  } } as unknown as WhatsAppConfigRepository;
  const posts: { name: string; language: string; category: string; components: { text: string }[] }[] = [];
  const gets: string[] = [];
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async (url, init) => {
    if (init?.method === "POST") {
      posts.push(JSON.parse(String(init.body)));
      if (state.fail) throw new Error("timeout");
      return Response.json({ status: state.status });
    }
    gets.push(String(url));
    return Response.json({ data: posts.map(post => ({ ...post, status: state.status })) });
  };
  const service = (adapter = new MetaCloudTemplateAdapter(configs)) => new RecoveryTemplateLifecycleUseCase(repo, adapter, configs);
  const selected = () => prisma.recoveryTemplateSelection.findUniqueOrThrow({
    where: { merchantId_step_channel: { merchantId: "store-a", step: 1, channel: "whatsapp" } }, include: { active: true, candidate: true },
  });
  return { prisma, repo, configs, state, posts, gets, service, selected };
}

test("concurrent monitors submit only the selected revision once with its own step and positional content", async t => {
  const { repo, service, posts, selected, prisma } = await fixture(t);
  const old = await repo.saveStep("store-a", "editor", { ...draft, body: "Anterior {{link}}" }, "123456789");
  await prisma.recoveryTemplateVersion.updateMany({ data: { status: "approved", contentSid: "old", nextCheckAt: null } });
  await prisma.recoveryTemplateSelection.updateMany({ data: { activeRevision: 1, candidateRevision: null } });
  await repo.saveStep("store-a", "editor", { ...draft, expectedRevision: 1, body: "Superada {{link}}" }, "123456789");
  await repo.saveStep("store-a", "editor", { ...draft, expectedRevision: 2 }, "123456789");
  const now = later(1);
  await Promise.all([service().processDue(now), service().processDue(now)]);
  assert.equal(posts.length, 1);
  assert.equal(posts[0].language, "pt_BR");
  assert.equal(posts[0].category, "MARKETING");
  assert.equal(posts[0].components[0].text, "Olá {{1}}. Retome {{2}} aqui.");
  const row = await selected();
  assert.equal(row.active?.id, old.id);
  assert.equal(row.candidate?.contentSid, posts[0].name);
  assert.equal(row.candidate?.status, "submitted");
  assert.equal(row.candidate?.wabaId, "123456789");
  assert.equal(row.candidate?.revision, 3);
});

test("identical text on different steps never collides and email never submits to Meta", async t => {
  const { service, posts, prisma } = await fixture(t);
  const lifecycle = service();
  for (const step of [0, 1, 2]) {
    const row = await lifecycle.saveStep("store-a", "author", { ...draft, step });
    assert.equal(row.status, "submitted");
    assert.equal(row.step, step);
    assert.equal(row.contentSid, posts[step].name);
  }
  const email = await lifecycle.saveStep("store-a", "editor", { ...draft, channel: "email", subject: "Oi" });
  assert.equal(email.status, "active");
  assert.equal(posts.length, 3);
  assert.equal(new Set(posts.map(p => p.name)).size, 3);
  assert.equal(await prisma.postSaleMessageTemplate.count(), 0);
});

test("unknown outcomes with an identifier reconcile via GET only after restart, lost claims never create again", async t => {
  const { service, state, posts, gets, repo, prisma } = await fixture(t);
  state.fail = true;
  const row = await service().saveStep("store-a", "editor", draft);
  assert.equal(row.status, "submission_unknown");
  assert.equal(row.contentSid, posts[0].name);
  const crash = await repo.saveStep("store-a", "editor", { ...draft, step: 2 }, "123456789");
  await prisma.recoveryTemplateVersion.update({ where: { id: crash.id }, data: { status: "submitting", claimToken: "expired" } });
  state.fail = false;
  await service().processDue(later(8));
  await service().processDue(later(16));
  assert.equal(posts.length, 1);
  // Each reconciliation reads the WABA snapshot, then looks for the image
  // companion by exact name. Neither lookup can submit the held revision.
  const requests = gets.map(url => new URL(url));
  assert.deepEqual(requests.map(url => url.searchParams.get("name")), [
    null, posts[0].name + "_visual_v1", null, posts[0].name + "_visual_v1",
  ]);
  assert.ok(requests.every(url => url.pathname.endsWith("/123456789/message_templates")));
  assert.equal((await prisma.recoveryTemplateVersion.findUniqueOrThrow({ where: { id: row.id } })).status, "submitted");
  const held = await prisma.recoveryTemplateVersion.findUniqueOrThrow({ where: { id: crash.id } });
  assert.equal(held.status, "submission_unknown");
  assert.equal(held.nextCheckAt, null);
});

test("account changed inside the adapter blocks the POST even after the monitor checked the merchant", async t => {
  const { state, repo, posts, service, selected } = await fixture(t);
  await repo.saveStep("store-a", "editor", draft, state.account);
  state.switchOnRead = 2;
  await service().processDue(later(1));
  assert.equal(posts.length, 0);
  const row = await selected();
  assert.equal(row.activeRevision, null);
  assert.equal(row.candidate?.wabaId, "123456789");
  assert.equal(row.candidate?.reason, "template_account_mismatch");
});

test("restoring version one after three publishes four using fresh verification without mutating one or submitting again", async t => {
  const { service, state, posts, gets, selected, repo } = await fixture(t);
  const lifecycle = service();
  state.status = "APPROVED";
  const first = await lifecycle.saveStep("store-a", "initial", draft);
  for (const expectedRevision of [1, 2]) {
    await lifecycle.saveStep("store-a", "editor", { ...draft, expectedRevision, body: "Mudança " + expectedRevision + " {{link}}", tone: "direct" });
  }
  assert.equal((await selected()).activeRevision, 3);
  const reads = gets.length;
  const restored = await lifecycle.restoreStep("store-a", "restorer", { step: 1, channel: "whatsapp", versionId: first.id, expectedRevision: 3 });
  assert.equal(gets.length, reads + 1);
  assert.equal(posts.length, 3);
  assert.notEqual(restored.id, first.id);
  assert.equal(restored.revision, 4);
  assert.equal(restored.authorId, "restorer");
  assert.equal(restored.body, first.body);
  assert.equal(restored.contentSid, first.contentSid);
  assert.deepEqual(restored.variableMap, first.variableMap);
  assert.equal(restored.tone, "friendly");
  assert.equal(restored.status, "approved");
  assert.equal((await selected()).active?.id, restored.id);
  assert.equal((await selected()).candidateRevision, null);
  assert.deepEqual(await repo.stepVersion("store-a", first.id), first);
});

test("foreign id, wrong channel or step, stale edits, paused status and changed WABA cannot overwrite the selection", async t => {
  const { service, state, selected, prisma, posts } = await fixture(t);
  state.status = "APPROVED";
  const lifecycle = service();
  const original = await lifecycle.saveStep("store-a", "editor", draft);
  await lifecycle.saveStep("store-a", "editor", { ...draft, expectedRevision: 1, body: "Nova {{link}}" });
  const before = await selected();
  const input = { step: 1, channel: "whatsapp", versionId: original.id, expectedRevision: 2 } as const;
  const restore = () => lifecycle.restoreStep("store-a", "editor", input);
  await assert.rejects(lifecycle.restoreStep("store-b", "editor", input), /version_not_found/);
  await assert.rejects(lifecycle.restoreStep("store-a", "editor", { ...input, step: 0 }), /version_not_found/);
  await assert.rejects(lifecycle.restoreStep("store-a", "editor", { ...input, channel: "email" }), /version_not_found/);
  await assert.rejects(lifecycle.restoreStep("store-a", "editor", { ...input, expectedRevision: 1 }), /template_revision_conflict/);
  state.status = "PAUSED";
  await assert.rejects(restore(), /previous_template_not_approved/);
  state.status = "APPROVED";
  state.switchOnRead = state.reads + 3;
  await assert.rejects(restore(), /template_connection_changed/);
  await assert.rejects(restore(), /template_account_mismatch/);
  assert.equal(posts.length, 2);
  assert.deepEqual(await selected(), before);
  assert.equal(await prisma.recoveryTemplateVersion.count(), 2);
});

test("email restoration copies subject and custom tone, requires current revision and leaves WhatsApp untouched", async t => {
  const { service, posts, gets, prisma } = await fixture(t);
  const lifecycle = service();
  const email = { ...draft, channel: "email", subject: "Primeiro assunto", tone: "custom", customTone: "Fale com calma" } as const;
  const first = await lifecycle.saveStep("store-a", "editor", email);
  await lifecycle.saveStep("store-a", "editor", { ...email, subject: "Novo assunto", expectedRevision: 1 });
  const input = { step: 1, channel: "email", versionId: first.id, expectedRevision: 2 } as const;
  const result = await lifecycle.restoreStep("store-a", "restorer", input);
  await assert.rejects(lifecycle.restoreStep("store-a", "restorer", input), /template_revision_conflict/);
  assert.equal(result.revision, 3);
  assert.equal(result.subject, "Primeiro assunto");
  assert.equal(result.customTone, "Fale com calma");
  assert.equal(result.body, draft.body);
  assert.equal(result.status, "active");
  assert.equal((await prisma.recoveryTemplateSelection.findFirstOrThrow()).activeRevision, 3);
  assert.equal(await prisma.recoveryTemplateVersion.count({ where: { channel: "whatsapp" } }), 0);
  assert.deepEqual([posts.length, gets.length], [0, 0]);
});
