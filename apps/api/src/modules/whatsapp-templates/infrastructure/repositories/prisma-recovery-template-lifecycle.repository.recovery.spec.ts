import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { RecoveryTemplateLifecycleUseCase } from "../../application/use-cases/recovery-template-lifecycle.use-case.js";
import { MetaCloudTemplateAdapter } from "../adapters/meta-cloud-template.adapter.js";
import type { WhatsAppConfigRepository } from "../../../whatsapp-channel/domain/ports/whatsapp-config-repository.port.js";
import { recoveryDatabase } from "../../../cart-recovery/__tests__/recovery-database.js";
import { PrismaRecoveryTemplateLifecycleRepository } from "./prisma-recovery-template-lifecycle.repository.js";

const draft = { step: 1, channel: "whatsapp", expectedRevision: 0, tone: "direct", body: "Retome {{link}}" } as const;
const email = { ...draft, channel: "email", subject: "Sua compra", tone: "custom", customTone: "Gentil e calmo" } as const;

async function fixture(t: TestContext) {
  const { prisma } = await recoveryDatabase(t);
  const repo = new PrismaRecoveryTemplateLifecycleRepository(prisma);
  const scope = { merchantId: "store-a", step: 1, channel: "whatsapp" };
  const selected = (patch = {}) => prisma.recoveryTemplateSelection.findUniqueOrThrow({
    where: { merchantId_step_channel: { ...scope, ...patch } }, include: { active: true, candidate: true },
  });
  return { prisma, repo, selected };
}

test("Zyon_TPL_04", async t => {
  const { repo, selected, prisma } = await fixture(t);
  await repo.ensure("store-a");
  const legacy = await repo.read("store-a");
  const version = await repo.saveStep("store-a", "editor", draft, "account");
  const other = await repo.saveStep("store-b", "author", { ...draft, body: "Outra loja {{link}}" }, "other-account");
  const first = await repo.saveStep("store-a", "editor", { ...draft, step: 0, body: "Primeira {{link}}" }, "account");
  const last = await repo.saveStep("store-a", "editor", { ...draft, step: 2, body: "Última {{link}}" }, "account");
  const saved = await repo.saveStep("store-a", "editor", email, null);
  assert.deepEqual((await selected({ channel: "email" })).active, saved);
  assert.equal(saved.revision, 1);
  assert.equal(saved.subject, "Sua compra");
  assert.equal(saved.customTone, "Gentil e calmo");
  assert.equal(saved.tone, "custom");
  assert.equal(saved.wabaId, null);
  assert.equal(version.authorId, "editor");
  assert.equal(version.body, draft.body);
  assert.equal(version.language, "pt_BR");
  assert.equal(version.wabaId, "account");
  assert.equal(version.metaBody, "Retome {{1}}");
  assert.deepEqual(version.variableMap, { 1: "link" });
  assert.match(version.contentHash, /^[0-9a-f]{64}$/);
  assert.ok(version.createdAt instanceof Date);
  const revised = await repo.saveStep("store-a", "author", { ...draft, expectedRevision: 1, tone: "premium", body: "Nova {{link}}" }, "account");
  assert.equal(revised.revision, 2);
  assert.equal(revised.tone, "premium");
  assert.notEqual(revised.contentHash, version.contentHash);
  assert.deepEqual((await selected()).candidate, revised);
  assert.equal((await selected()).active, null);
  assert.deepEqual((await selected({ merchantId: "store-b" })).candidate, other);
  assert.deepEqual((await selected({ step: 0 })).candidate, first);
  assert.deepEqual((await selected({ step: 2 })).candidate, last);
  assert.deepEqual((await selected({ channel: "email" })).active, saved);
  assert.deepEqual(await prisma.recoveryTemplateVersion.findUnique({ where: { id: version.id } }), version);
  assert.deepEqual(await repo.read("store-a"), legacy);
  await prisma.merchant.deleteMany({ where: { id: "store-a" } });
  assert.deepEqual(await prisma.recoveryTemplateVersion.findMany(), [other]);
  assert.equal(await prisma.recoveryTemplateSelection.count(), 1);
});

test("only one writer can publish each expected revision including an empty step", async t => {
  const { repo, selected, prisma } = await fixture(t);
  for (const expectedRevision of [0, 1]) {
    const results = await Promise.allSettled(["A", "B"].map(author =>
      repo.saveStep("store-a", author, { ...email, expectedRevision, subject: author }, null)));
    const [winner] = results.filter(r => r.status === "fulfilled");
    assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
    const [loser] = results.filter(r => r.status === "rejected");
    assert.match(loser.reason.message, /template_revision_conflict/);
    const selection = await selected({ channel: "email" });
    assert.deepEqual(selection.active, winner.value);
    assert.equal(selection.active?.authorId, selection.active?.subject);
    assert.equal(selection.candidate, null);
    assert.equal(selection.revision, expectedRevision + 1);
    assert.equal(await prisma.recoveryTemplateVersion.count(), selection.revision);
  }
});

test("failed or stale edits never publish, and new candidates leave the last approved selection intact", async t => {
  const { repo, selected, prisma } = await fixture(t);
  const active = await repo.saveStep("store-a", "editor", draft, "account");
  await prisma.recoveryTemplateVersion.update({ where: { id: active.id }, data: { status: "approved", contentSid: "previous" } });
  await prisma.recoveryTemplateSelection.updateMany({ data: { activeRevision: 1, candidateRevision: null } });
  for (const invalid of [{ body: "ausente" }, { expectedRevision: 4 }, { step: 3 }, { expectedRevision: -1 },
    { tone: "custom" as const }, { customTone: "incompatível" }]) {
    await assert.rejects(repo.saveStep("store-a", "editor", { ...draft, expectedRevision: 1, ...invalid }, "account"), /template_|recovery_/);
  }
  assert.equal(await prisma.recoveryTemplateVersion.count(), 1);
  await repo.saveStep("store-a", "editor", { ...draft, expectedRevision: 1, body: "Nova {{link}}" }, "account");
  assert.equal((await selected()).active?.contentSid, "previous");
  assert.equal((await selected()).candidate?.revision, 2);
  await repo.saveStep("store-a", "editor", email, null);
  assert.equal((await selected()).active?.contentSid, "previous");
  assert.equal((await selected()).candidate?.revision, 2);
});

async function approvals(t: TestContext) {
  const f = await fixture(t);
  const state = { account: "12345678", switchAfterGet: false, postStatus: "PENDING" };
  const configs = { async findByMerchantId(merchantId: string) {
    return { merchantId, enabled: true, provider: "META_CLOUD", status: "ACTIVE",
      credentials: { accessToken: "fixture", wabaId: state.account, phoneNumberId: "987654321" } };
  } } as unknown as WhatsAppConfigRepository;
  const templates: { name: string; language: string; category: string; components: { text: string }[]; status: string }[] = [];
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async (_url, init) => {
    if (init?.method === "POST") {
      templates.push({ ...JSON.parse(String(init.body)), status: state.postStatus });
      return Response.json({ status: state.postStatus });
    }
    if (state.switchAfterGet) state.account = "9999999";
    return Response.json({ data: templates });
  };
  await f.prisma.$executeRawUnsafe("CREATE TABLE whatsapp_channel_configs(id text PRIMARY KEY, merchant_id text, status text, enabled boolean, provider text)");
  const service = () => new RecoveryTemplateLifecycleUseCase(f.repo, new MetaCloudTemplateAdapter(configs), configs);
  const save = (revision: number, step = 1) => service().saveStep("store-a", "editor",
    { ...draft, expectedRevision: revision - 1, step, body: "Versão " + revision + " {{link}}" });
  const poll = (minutes: number) => service().processDue(new Date(Date.now() + minutes * 60_000));
  return { ...f, state, templates, save, poll };
}

test("approving revision three before two records the late approval only in history", async t => {
  const { save, poll, templates, selected, prisma } = await approvals(t);
  await save(1);
  templates[0].status = "APPROVED";
  await poll(2);
  assert.equal((await selected()).activeRevision, 1);
  const second = await save(2);
  const third = await save(3);
  assert.equal((await selected()).activeRevision, 1);
  templates[2].status = "APPROVED";
  await poll(4);
  assert.equal((await selected()).active?.id, third.id);
  assert.equal((await selected()).candidateRevision, null);
  templates[1].status = "APPROVED";
  await poll(6);
  const late = await prisma.recoveryTemplateVersion.findUniqueOrThrow({ where: { id: second.id } });
  assert.equal(late.status, "approved");
  assert.equal(late.contentSid, templates[1].name);
  assert.equal((await selected()).active?.id, third.id);
  assert.equal(await prisma.recoveryAttempt.count(), 0);
});

test("rejection and pause preserve the approved predecessor, then a suspended active loses eligibility", async t => {
  const { state, save, poll, templates, selected } = await approvals(t);
  state.postStatus = "APPROVED";
  const first = await save(1);
  assert.equal((await selected()).active?.id, first.id);
  state.postStatus = "PENDING";
  await save(2);
  for (const [i, status] of ["REJECTED", "PAUSED"].entries()) {
    templates[1].status = status;
    await poll(2 + 2 * i);
    assert.equal((await selected()).active?.id, first.id);
    assert.equal((await selected()).candidate?.status, status.toLowerCase());
  }
  templates[0].status = "PAUSED";
  await poll(8);
  assert.equal((await selected()).activeRevision, null);
});

test("provider identity, language, category, body and post-read account must match exactly before promotion", async t => {
  const { save, poll, selected, templates, state } = await approvals(t);
  await save(1);
  const known = structuredClone(templates[0]);
  const changes = [
    { language: "pt_PT" }, { name: "another_template" }, { category: "UTILITY" },
    { components: [{ type: "BODY", text: "Outra versão {{1}}" }] }, {},
  ];
  for (const [i, change] of changes.entries()) {
    templates[0] = { ...known, ...change, status: "APPROVED" };
    state.switchAfterGet = i === changes.length - 1;
    await poll(2 * (i + 1));
    assert.equal((await selected()).activeRevision, null);
    assert.notEqual((await selected()).candidate?.status, "approved");
    assert.equal((await selected()).candidate?.wabaId, "12345678");
  }
  assert.equal(state.account, "9999999");
});
