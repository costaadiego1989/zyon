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
  assert.equal(gets.length, 2);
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
