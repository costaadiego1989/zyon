import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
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
