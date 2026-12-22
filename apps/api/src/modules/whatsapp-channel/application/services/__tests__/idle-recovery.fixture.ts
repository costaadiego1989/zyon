import { GenerateNudgeUseCase } from "../../../../storefront/application/use-cases/generate-nudge.use-case.js";
import type { NudgeCopyInput } from "../../../../storefront/domain/ports/conversation.port.js";
import { createHash, randomUUID } from "node:crypto";
import type { TestContext } from "node:test";
import { createPrismaClient } from "../../../../../shared/persistence/prisma-client.js";
import { PrismaWhatsAppHandoffRepository } from "../../../infrastructure/repositories/prisma-whatsapp-handoff.repository.js";
import { MetaCloudSenderAdapter } from "../../../infrastructure/adapters/meta-cloud-sender.adapter.js";
import { captureAiAuthority, createOwnContextReceipt } from "../../../domain/services/whatsapp-ai-authority.js";
import { WhatsAppTurnContext } from "../../../domain/services/whatsapp-turn-context.js";
import { WhatsAppAiDispatchFence } from "../whatsapp-ai-dispatch-fence.js";
import { WhatsAppIdleJob } from "../whatsapp-idle.job.js";

// Only synthetic records on the same disposable loopback database as whatsapp-idle.integration.spec.
export async function idleFixture(t: TestContext, isolatedDb?: ReturnType<typeof createPrismaClient>) {
  // An injected test client owns a disposable schema and its teardown.
  const db = isolatedDb ?? createPrismaClient("postgresql://postgres@127.0.0.1:15565/athom_qa");
  const merchantId = "qa_idle_" + randomUUID(), configId = randomUUID(), id = randomUUID();
  const deviceId = "META_CLOUD:" + configId, buyerPhone = "+5511000000000", conversationId = randomUUID();
  const provider = "META_CLOUD", accountId = "123456789";
  const credentials = { accessToken: "synthetic", phoneNumberId: accountId, wabaId: "987654321" };
  const delivery = db.whatsAppDelivery;
  const rows = () => delivery.findMany({ where: { merchantId }, orderBy: { createdAt: "asc" } });
  const requests: { text: { body: string }; biz_opaque_callback_data: string }[] = [];
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const advance = (ms: number) => { now += ms; };
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    requests.push(JSON.parse(String(init.body)));
    return Response.json({ messages: [{ id: "wamid." + requests.length }] });
  });
  if (!isolatedDb) t.after(async () => {
    await delivery.deleteMany({ where: { merchantId } });
    await db.whatsAppWebhookInbox.deleteMany({ where: { merchantId } });
    await db.whatsAppSession.deleteMany({ where: { merchantId } });
    await db.whatsAppChannelConfig.deleteMany({ where: { merchantId } });
    await db.completedOrder.deleteMany({ where: { merchantId } });
    await db.checkoutSession.deleteMany({ where: { merchantId } });
    await db.checkoutSetting.deleteMany({ where: { merchantId } });
    await db.merchant.delete({ where: { id: merchantId } });
    await db.$disconnect();
  });
  await db.merchant.create({ data: { id: merchantId, name: "Synthetic" } });
  const config = await db.whatsAppChannelConfig.create({ data: { id: configId, merchantId, provider, credentials,
    status: "ACTIVE", enabled: true } });
  const old = new Date(now - 180000);
  const state = { version: 1, stage: "store", conversationId, revision: "new" };
  await db.whatsAppSession.create({ data: { id, merchantId, buyerPhone, deviceId, conversationState: state, lastActivityAt: old } });
  const streamKey = createHash("sha256").update(JSON.stringify([merchantId, configId, "message", buyerPhone.slice(1)])).digest("hex");
  async function activity(time: Date) {
    const inboxId = randomUUID();
    const aiAuthority = captureAiAuthority({ merchantId, configId, whatsappSessionId: id, deviceId, buyerPhone, provider, accountId,
      checkoutSessionId: null, conversationId, revision: "old", binding: null }, inboxId);
    const ownContextReceipt = createOwnContextReceipt(aiAuthority, { checkoutSessionId: null, conversationId, revision: state.revision });
    await db.whatsAppSession.update({ where: { id }, data: { lastActivityAt: time } });
    return db.whatsAppWebhookInbox.create({ data: { merchantId, configId, deviceId, streamKey, kind: "message", payloadHash: "synthetic",
      payload: { merchantId, deviceId, fromNumber: buyerPhone, provider, timestamp: time.getTime(), providerTimestampVerified: true },
      id: inboxId, dedupKey: randomUUID(), eventId: randomUUID(), status: "processed",
      createdAt: time, processedAt: time, responseState: { sessionId: id, sessionApplied: true, phase: "complete",
        aiAuthority: { ...aiAuthority }, ownContextReceipt: JSON.parse(JSON.stringify(ownContextReceipt)), sent: [{ index: 0, messageId: "a" }] } } });
  }
  const inbox = await activity(old);
  const scope = { merchantId, sessionId: conversationId };
  await db.checkoutSession.create({ data: { ...scope, conversationId, globalUserId: conversationId,
    cart: { items: [] }, createdAt: old, updatedAt: old } });
  await db.checkoutSetting.create({ data: { merchantId, mode: "silent_until_trigger", widgetBehavior: {}, handoff: {}, suppressionRules: {},
    interventionPolicy: { idleSeconds: 180 }, triggerRules: [{ trigger: "idle_30_seconds", enabled: true }] } });
  const handoff = new PrismaWhatsAppHandoffRepository(db);
  const fence = new WhatsAppAiDispatchFence(db, handoff, new WhatsAppTurnContext());
  const adapter = new MetaCloudSenderAdapter({ findById: (key: string) => db.whatsAppChannelConfig.findUnique({ where: { id: key } }) } as never);
  const generated: NudgeCopyInput[] = [];
  const options = { generate: async (_input: NudgeCopyInput) => "Quer ajuda com a escolha?" };
  const nudges = new GenerateNudgeUseCase({ generateNudge: async (input: NudgeCopyInput) => {
    generated.push(input);
    return { schemaVersion: 1, merchantId: input.merchantId, requestId: input.reviewRequestId, reviewId: randomUUID(),
      offerIndex: null, message: await options.generate(input) };
  } } as never, db);
  const job = () => new WhatsAppIdleJob(db, handoff, fence, adapter, nudges);
  const policy = (whatsapp: { mode: "ai"; tone: string; revision: number } | { mode: "fixed"; text: string; revision: number },
    timing = {}) => db.checkoutSetting.update({ where: { merchantId }, data: { interventionPolicy: {
      idleSeconds: 180, ...timing, idlePolicies: { whatsapp, storefront: { mode: "fixed", text: "Somente site", revision: 5 } } } } });
  return { db, job, generated, options, policy, advance, requests, rows, activity, scope, merchantId, configId, id, old, inbox, adapter, config, handoff, fence };
}
