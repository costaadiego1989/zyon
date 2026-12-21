import { GenerateNudgeUseCase } from "../../../storefront/application/use-cases/generate-nudge.use-case.js";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import test, { after, type TestContext } from "node:test";
import { createPrismaClient } from "../../../../shared/persistence/prisma-client.js";
import { PrismaWhatsAppHandoffRepository } from "../../infrastructure/repositories/prisma-whatsapp-handoff.repository.js";
import { MetaCloudSenderAdapter } from "../../infrastructure/adapters/meta-cloud-sender.adapter.js";
import { captureAiAuthority, createOwnContextReceipt } from "../../domain/services/whatsapp-ai-authority.js";
import { WhatsAppAiDispatchFence } from "./whatsapp-ai-dispatch-fence.js";
import { WhatsAppTurnContext } from "../../domain/services/whatsapp-turn-context.js";
import { WhatsAppIdleJob } from "./whatsapp-idle.job.js";
import { HandleStatusUpdateUseCase } from "../use-cases/handle-status-update.use-case.js";

// Same disposable loopback fixture as whatsapp-idle-recovery.integration.spec.ts. Never inherit DATABASE_URL.
const db = createPrismaClient("postgresql://postgres@127.0.0.1:15565/athom_qa");
after(async () => { await db.$disconnect(); });

async function fixture(t: TestContext, scenario: string) {
  const merchantId = "qa_idle_" + randomUUID(), configId = randomUUID(), id = randomUUID(), inboxId = randomUUID();
  const deviceId = "META_CLOUD:" + configId, buyerPhone = "+5511000000000", conversationId = randomUUID();
  const provider = "META_CLOUD", accountId = "123456789", old = new Date(Date.now() - 185000);
  const credentials = { accessToken: "synthetic", phoneNumberId: accountId, wabaId: "987654321" };
  const requests: any[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    requests.push(JSON.parse(String(init.body)));
    return Response.json({ messages: [{ id: "wamid.test" }] });
  });
  t.after(async () => {
    await db.whatsAppDelivery.deleteMany({ where: { merchantId } });
    await db.whatsAppWebhookInbox.deleteMany({ where: { merchantId } });
    await db.whatsAppSession.deleteMany({ where: { merchantId } });
    await db.whatsAppChannelConfig.deleteMany({ where: { merchantId } });
    await db.completedOrder.deleteMany({ where: { merchantId } });
    await db.checkoutSession.deleteMany({ where: { merchantId } });
    await db.checkoutSetting.deleteMany({ where: { merchantId } });
    await db.merchant.delete({ where: { id: merchantId } });
  });
  await db.merchant.create({ data: { id: merchantId, name: "Synthetic" } });
  const config = await db.whatsAppChannelConfig.create({ data: { id: configId, merchantId, provider, credentials,
    status: "ACTIVE", enabled: true } });
  const state = { version: 1, stage: "store", conversationId, revision: "new" };
  await db.whatsAppSession.create({ data: { id, merchantId, buyerPhone, deviceId, conversationState: state,
    status: scenario === "handoff" ? "handoff" : "active", lastActivityAt: old } });
  const streamKey = createHash("sha256").update(JSON.stringify([merchantId, configId, "message", buyerPhone.slice(1)])).digest("hex");
  const aiAuthority = captureAiAuthority({ merchantId, configId, whatsappSessionId: id, deviceId, buyerPhone, provider, accountId,
    checkoutSessionId: null, conversationId, revision: "old", binding: null }, inboxId);
  const ownContextReceipt = createOwnContextReceipt(aiAuthority, { checkoutSessionId: null, conversationId, revision: scenario === "stale" ? "past" : "new" });
  const turn = { merchantId, configId, deviceId, streamKey, kind: "message", payloadHash: "synthetic",
    payload: { merchantId, deviceId, fromNumber: buyerPhone, provider, timestamp: scenario === "expired" ? Date.now() - 86400001 : old.getTime(), providerTimestampVerified: true } };
  await db.whatsAppWebhookInbox.create({ data: { ...turn, id: inboxId, dedupKey: randomUUID(), eventId: randomUUID(), status: "processed",
    createdAt: old, processedAt: old, responseState: { sessionId: id, sessionApplied: true, phase: "complete",
      aiAuthority: { ...aiAuthority }, ownContextReceipt: JSON.parse(JSON.stringify(ownContextReceipt)), sent: [{ index: 0, messageId: "a" }] } } });
  if (scenario === "pending") await db.whatsAppWebhookInbox.create({ data: { ...turn, dedupKey: randomUUID(), eventId: randomUUID(), status: "pending" } });
  await db.checkoutSession.create({ data: { merchantId, sessionId: conversationId, conversationId, globalUserId: conversationId,
    cart: { items: scenario === "cart" ? [{ sku: "item-1" }] : [] }, createdAt: old, updatedAt: old } });
  if (scenario === "paid") await db.completedOrder.create({ data: { merchantId, sessionId: conversationId, externalOrderId: randomUUID(),
    orderTotal: 20, currency: "BRL", completedAt: old } });
  await db.checkoutSetting.create({ data: { merchantId, mode: scenario === "manual" ? "manual_only" : "silent_until_trigger", widgetBehavior: {}, handoff: {}, suppressionRules: {},
    interventionPolicy: { idleSeconds: scenario === "early" ? 600 : 180 }, triggerRules: [{ trigger: "idle_30_seconds", enabled: scenario !== "disabled" }] } });
  const handoff = new PrismaWhatsAppHandoffRepository(db);
  const fence = new WhatsAppAiDispatchFence(db, handoff, new WhatsAppTurnContext());
  const adapter = new MetaCloudSenderAdapter({ findById: async () => {
    if (scenario === "resumed") await db.whatsAppSession.update({ where: { id }, data: { lastActivityAt: new Date() } });
    return config;
  } } as never);
  const nudges = new GenerateNudgeUseCase({ generateNudge: () => assert.fail("unexpected legacy generation") } as never, db);
  return { requests, adapter, handoff, fence, nudges, merchantId, configId, providerAccountId: accountId, old, id, job: new WhatsAppIdleJob(db, handoff, fence, adapter, nudges) };
}

for (const scenario of ["browsing", "cart", "early", "handoff", "paid", "pending", "expired", "disabled", "manual", "stale", "resumed"])
  test("WhatsApp idle through Meta transport and local PostgreSQL: " + scenario, async t => {
    const f = await fixture(t, scenario);
    await Promise.all([f.job.scan(), f.job.scan()]); await f.job.scan();
    if (!["browsing", "cart"].includes(scenario)) return assert.equal(f.requests.length, 0);
    assert.equal(f.requests.length, 1);
    assert.match(f.requests[0].text.body, scenario === "cart" ? /carrinho/ : /produto/);
    assert.equal((await db.whatsAppSession.findUniqueOrThrow({ where: { id: f.id } })).lastActivityAt.getTime(), f.old.getTime());
    const correlationId = f.requests[0].biz_opaque_callback_data;
    const receipt = new HandleStatusUpdateUseCase(db);
    const input = { merchantId: f.merchantId, configId: f.configId, providerAccountId: f.providerAccountId, correlationId, messageId: "wamid.test" };
    const row = () => db.whatsAppDelivery.findUniqueOrThrow({ where: { id: correlationId } });
    await receipt.receiveMetaReceipt({ ...input, merchantId: "other", status: "read" });
    assert.equal((await row()).providerMessageId, input.messageId);
    assert.equal(((await row()).response as any).receipt, undefined);
    for (const status of ["sent", "delivered", "sent"]) await receipt.receiveMetaReceipt({ ...input, status });
    assert.equal(((await row()).response as any).receipt.status, "delivered");
  });

test("idle resolves the official sender and locked session through the channel bindings", async t => {
  const { NestFactory } = await import("@nestjs/core");
  const { Module } = await import("@nestjs/common");
  const { WHATSAPP_HANDOFF_READER } = await import("../../domain/ports/whatsapp-handoff-reader.port.js");
  const { WHATSAPP_SENDER_PORT } = await import("../../domain/ports/whatsapp-sender.port.js");
  const { PRISMA_CLIENT } = await import("../../../../shared/persistence/persistence.module.js");
  const fixtureData = await fixture(t, "cart");
  @Module({ providers: [
    WhatsAppIdleJob,
    { provide: GenerateNudgeUseCase, useValue: fixtureData.nudges },
    { provide: PRISMA_CLIENT, useValue: db },
    { provide: WhatsAppAiDispatchFence, useValue: fixtureData.fence },
    { provide: WHATSAPP_HANDOFF_READER, useValue: fixtureData.handoff },
    { provide: WHATSAPP_SENDER_PORT, useValue: fixtureData.adapter },
  ] })
  class IdleFixture {}
  const app = await NestFactory.createApplicationContext(IdleFixture, { logger: false, abortOnError: false });
  try {
    await app.get(WhatsAppIdleJob).scan();
    assert.equal(fixtureData.requests.length, 1);
    assert.match(fixtureData.requests[0].text.body, /carrinho/);
  } finally {
    await app.close();
  }
});
