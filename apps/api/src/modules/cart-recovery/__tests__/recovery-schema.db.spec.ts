import test from "node:test";
import assert from "node:assert/strict";
import { recoveryDatabase } from "./recovery-database.js";

const version = {
  merchantId: "store-a", step: 1, channel: "email", revision: 1, authorId: "editor",
  tone: "direct", subject: "Sua compra", body: "Acesse {{link}}", variableMap: {}, contentHash: "digest",
};

test("migration preserves the shared template and does not fabricate history, sends or reminders", async t => {
  const { prisma } = await recoveryDatabase(t, async sql => {
    await sql.query(`INSERT INTO post_sale_message_templates(id,merchant_id,type,channel,name,body,updated_at,meta_revision,meta_status)
      VALUES ('legacy','store-a','cart_recovery','whatsapp','Legado','Meu texto {{link}}',now(),7,'approved');
      INSERT INTO recovery_attempts(id,merchant_id,session_id,global_user_id,abandonment_reason,abandonment_score,strategy_json,status)
      VALUES ('attempt','store-a','s','buyer','idle',1,'{}','sent')`);
  });
  assert.deepEqual(await prisma.postSaleMessageTemplate.findMany({ select: { type: true, body: true, metaRevision: true, metaStatus: true } }),
    [{ type: "cart_recovery", body: "Meu texto {{link}}", metaRevision: 7, metaStatus: "approved" }]);
  assert.deepEqual(await prisma.recoveryAttempt.findMany({ select: { status: true, templateRevision: true } }),
    [{ status: "sent", templateRevision: null }]);
  assert.equal(await prisma.recoveryTemplateVersion.count(), 0);
  assert.equal(await prisma.recoveryTemplateSelection.count(), 0);
  assert.equal(await prisma.recoveryFollowUp.count(), 0);
});

test("both pointers require a version in the same store, step and channel", async t => {
  const { prisma } = await recoveryDatabase(t);
  await prisma.recoveryTemplateVersion.create({ data: version });
  await assert.rejects(prisma.recoveryTemplateVersion.create({ data: version }), { code: "P2002" });
  const scope = { merchantId: "store-a", step: 1, channel: "email", revision: 1 };
  for (const change of [{ merchantId: "store-b" }, { step: 2 }, { channel: "whatsapp" }]) {
    for (const pointer of ["activeRevision", "candidateRevision"]) {
      await assert.rejects(prisma.recoveryTemplateSelection.create({ data: { ...scope, ...change, [pointer]: 1 } }), { code: "P2003" });
    }
  }
  const selection = await prisma.recoveryTemplateSelection.create({ data: { ...scope, activeRevision: 1 }, include: { active: true } });
  assert.equal(selection.active?.body, version.body);
  await assert.rejects(prisma.recoveryTemplateVersion.updateMany({ data: { body: "substituído" } }), /immutable/);
});

test("actual sends cannot reference another scope, merchant deletion removes content and keeps unrelated attempts", async t => {
  const { prisma } = await recoveryDatabase(t);
  const template = await prisma.recoveryTemplateVersion.create({ data: { ...version, step: 0 } });
  const attempt = { merchantId: "store-a", sessionId: "s", globalUserId: "u", abandonmentReason: "idle", abandonmentScore: 1,
    strategyJson: {}, channel: "email", templateMerchantId: "store-a", templateStep: 0, templateChannel: "email", templateRevision: 1 };
  for (const change of [{ merchantId: "store-b" }, { channel: "whatsapp_template" }, { templateStep: 1 }, { templateRevision: 2 }]) {
    await assert.rejects(prisma.recoveryAttempt.create({ data: { ...attempt, ...change } }), /constraint|foreign key/i);
  }
  const created = await prisma.recoveryAttempt.create({ data: attempt, include: { templateVersion: true } });
  assert.equal(created.templateVersion?.id, template.id);
  const reminder = { merchantId: "store-a", sessionId: "s", attemptId: created.id, step: 1, channel: "email", dueAt: new Date(),
    expiresAt: new Date(), templateMerchantId: "store-a", templateStep: 0, templateChannel: "email", templateRevision: 1 };
  await assert.rejects(prisma.recoveryFollowUp.create({ data: reminder }), /constraint/i);
  await prisma.recoveryTemplateVersion.create({ data: version });
  await prisma.recoveryFollowUp.create({ data: { ...reminder, templateStep: 1 } });
  await prisma.merchant.deleteMany({ where: { id: "store-a" } });
  assert.equal(await prisma.recoveryTemplateVersion.count(), 0);
  assert.equal((await prisma.recoveryAttempt.findUniqueOrThrow({ where: { id: created.id } })).templateRevision, null);
  assert.equal((await prisma.recoveryFollowUp.findFirstOrThrow()).templateRevision, null);
});
