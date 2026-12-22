import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { recoveryDatabase } from "../__tests__/recovery-database.js";
import { RecoveryMessageJournal } from "../infrastructure/recovery-message-journal.js";
import { RecoveryAttemptDetailsService } from "./recovery-attempt-details.service.js";

async function setup(t: TestContext) {
  const { prisma, sql } = await recoveryDatabase(t);
  await sql.query("CREATE TABLE buyer_accounts(global_user_id text PRIMARY KEY, email text, display_name text, phone text)");
  const row = await prisma.recoveryAttempt.create({ data: {
    merchantId: "store-a", sessionId: "session", globalUserId: "user", abandonmentReason: "hesitation",
    abandonmentScore: .8, strategyJson: {}, channel: "email", status: "sent", sentAt: new Date(),
  } });
  const service = new RecoveryAttemptDetailsService(prisma);
  const journal = new RecoveryMessageJournal(prisma);
  const snapshot = { name: "Ana", recipient: "ana@example.invalid", phone: null, email: "ana@example.invalid",
    subject: "Retome", body: "Olá Ana", template: null };
  return { prisma, service, journal, id: row.id, snapshot };
}

test("the effective selection survives a revalidation with the same correlation and channel", async t => {
  const { service, journal, id, snapshot } = await setup(t);
  const discarded = await journal.prepare("store-a", id, "email", { ...snapshot, name: "Não utilizado",
    body: "Descartado", step: 0, template_source: "step", template_revision: 1 });
  await journal.complete(discarded, { status: "skipped", reason: "template_revision_changed" });
  const sent = await journal.prepare("store-a", id, "email", { ...snapshot, step: 0, template_source: "step", template_revision: 2 });
  await journal.complete(sent, { status: "sent", messageId: "mail" });
  const page = await service.list("store-a");
  assert.equal(page.total, 1);
  assert.equal(page.data[0].customer.name, "Ana");
  assert.equal(page.data[0].delivery_status, "accepted");
  assert.equal(page.data[0].template_revision, 2);
  const detail = await service.detail("store-a", id);
  assert.equal(detail.messages.length, 1);
  const [message] = detail.messages;
  assert.deepEqual([message.step, message.channel, message.template_revision, message.body], [0, "email", 2, "Olá Ana"]);
  assert.ok(message.sent_at instanceof Date);
  assert.equal(detail.suppressed[0].reason, "template_revision_changed");
  assert.doesNotMatch(JSON.stringify(detail), /Descartado|Não utilizado/);
});

test("a historical snapshot without a version is distinct from shared templates", async t => {
  const { service, journal, id, snapshot, prisma } = await setup(t);
  const first = await journal.prepare("store-a", id, "email", snapshot);
  await journal.complete(first, { status: "sent", messageId: "mail" });
  const follow = await prisma.recoveryFollowUp.create({ data: { merchantId: "store-a", attemptId: id, sessionId: "session",
    step: 1, dueAt: new Date(), expiresAt: new Date(Date.now() + 60000) } });
  const shared = await journal.prepare("store-a", follow.id, "email", { ...snapshot, template_source: "legacy", step: 1 });
  await journal.complete(shared, { status: "sent", messageId: "reminder" });
  const detail = await service.detail("store-a", id);
  assert.deepEqual(detail.messages.map(m => [m.step, m.template_source, m.template_revision]), [[0, null, null], [1, "legacy", null]]);
  assert.equal((await service.list("store-a")).data[0].template_revision, null);
});

test("history requires the sending merchant on both attempt and message", async t => {
  const { service, journal, id, snapshot } = await setup(t);
  await journal.prepare("store-b", id, "email", snapshot);
  await assert.rejects(service.detail("store-b", id), /recovery_attempt_not_found/);
  assert.deepEqual(await service.list("store-b"), { data: [], total: 0 });
  const detail = await service.detail("store-a", id);
  assert.deepEqual(detail.messages, []);
  assert.equal(detail.template_revision, null);
  assert.doesNotMatch(JSON.stringify(detail), /ana@example.invalid|Olá Ana/);
});
