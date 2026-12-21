import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { recoveryDatabase } from "../../../cart-recovery/__tests__/recovery-database.js";
import { RecoveryMessageJournal } from "../../../cart-recovery/infrastructure/recovery-message-journal.js";
import { HandleStatusUpdateUseCase } from "./handle-status-update.use-case.js";

async function setup(t: TestContext) {
  const { prisma } = await recoveryDatabase(t);
  const journal = new RecoveryMessageJournal(prisma);
  const handler = new HandleStatusUpdateUseCase(prisma);
  const input = { merchantId: "store-a", configId: "cfg", providerAccountId: "phone-id",
    messageId: "wamid.local", correlationId: "rec_contact", timestamp: "1750000000", status: "read" };
  const prepare = (correlationId = input.correlationId) =>
    journal.prepare(input.merchantId, correlationId, "whatsapp_template", { step: 0,
      template_source: "step", template_revision: 3, name: null, email: null, phone: null,
      recipient: "+5511999991111", body: "Mensagem", subject: null, template: "abc", providerAccountId: input.providerAccountId }, input.configId);
  const id = await prepare();
  const read = () => prisma.recoveryMessage.findUniqueOrThrow({ where: { id } });
  return { input, prepare, read, journal, id, handler };
}

test("Zyon_REC_09", async t => {
  const { input, read, journal, id, handler } = await setup(t);
  await handler.receiveMetaReceipt(input);
  await journal.complete(id, { status: "sent", messageId: input.messageId });
  for (const status of ["delivered", "sent", "read", "failed"]) {
    await handler.receiveMetaReceipt({ ...input, timestamp: "1750000010", status, errorCode: 123 });
  }
  const row = await read();
  assert.equal(row.status, "read");
  assert.equal(row.providerMessageId, input.messageId);
  assert.equal(row.readAt?.getTime(), 1750000000000);
  assert.equal(row.deliveredAt?.getTime(), 1750000010000);
  assert.equal(row.reason, null);
  assert.equal(row.failedAt, null);
});

test("authenticated account, supplied correlation and known provider ID must all agree", async t => {
  const { input, read, journal, id, handler } = await setup(t);
  await journal.complete(id, { status: "sent", messageId: input.messageId });
  for (const change of [{ merchantId: "foreign" }, { configId: "other" }, { providerAccountId: "other" },
    { providerAccountId: undefined }, { correlationId: "rec_other" }, { messageId: "wamid.other" }]) {
    await handler.receiveMetaReceipt({ ...input, ...change });
    const saved = await read();
    assert.deepEqual([saved.status, saved.deliveredAt, saved.readAt], ["accepted", null, null]);
  }
  await handler.receiveMetaReceipt({ ...input, correlationId: undefined });
  assert.equal((await read()).status, "read");
});

test("ambiguous dispatch and invalid receipts cannot claim an unbound record", async t => {
  const { input, prepare, read, journal, id, handler } = await setup(t);
  for (const change of [{ timestamp: "0" }, { messageId: "bad id" }, { timestamp: "999999999999" }]) {
    await handler.receiveMetaReceipt({ ...input, ...change });
    assert.equal((await read()).providerMessageId, null);
  }
  const duplicate = await prepare();
  await handler.receiveMetaReceipt(input);
  assert.equal((await read()).status, "dispatching");
  await journal.complete(duplicate, { status: "skipped", reason: "template_revision_changed" });
  await handler.receiveMetaReceipt(input);
  assert.equal((await read()).status, "read");
  const skipped = (await journal.list(input.merchantId, [input.correlationId])).find(row => row.id === duplicate);
  assert.equal(skipped?.status, "skipped");
  assert.equal(skipped?.read_at, null);
  assert.equal((await read()).id, id);
});
