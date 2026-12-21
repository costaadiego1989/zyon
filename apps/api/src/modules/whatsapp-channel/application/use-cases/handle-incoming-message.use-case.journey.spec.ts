import "reflect-metadata";
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { InMemoryDomainEventBus } from "../../../../shared/events/in-memory-domain-event-bus.js";
import { journeyDatabase } from "../../../checkout/__tests__/journey-database.js";
import { JourneyProjector } from "../../../checkout/infrastructure/jobs/journey-projector.js";
import type { WhatsAppInboxEvent } from "../../domain/ports/whatsapp-webhook-inbox.port.js";
import type { WhatsAppSessionEntity } from "../../domain/ports/whatsapp-session-repository.port.js";
import { AcceptBubbleWhatsWebhookUseCase } from "./accept-bubblewhats-webhook.use-case.js";
import { HandleIncomingMessageUseCase, type IncomingMessageInput } from "./handle-incoming-message.use-case.js";

const merchantId = "store-a";
const timestamp = Date.parse("2026-01-02T00:00:00Z");
async function setup(t: TestContext) {
  const { prisma, sql } = await journeyDatabase(t);
  await sql.query("INSERT INTO whatsapp_sessions(id,merchant_id) VALUES ('wa', 'store-a')");
  const events: WhatsAppInboxEvent[] = [];
  const accept = new AcceptBubbleWhatsWebhookUseCase({} as never,
    { accept: async (batch: WhatsAppInboxEvent[]) => { events.push(...batch); } } as never);
  const session = { merchantId, id: "wa", deviceId: "META_CLOUD:config", status: "active",
    conversationState: { conversationId: "origin" } } as WhatsAppSessionEntity;
  const bus = new InMemoryDomainEventBus();
  const projector = new JourneyProjector(prisma, bus);
  const handler = new HandleIncomingMessageUseCase({ execute: async () => ({ whatsappSession: session }) } as never,
    {} as never, {} as never, {} as never, undefined, { execute: async () => undefined } as never,
    bus, undefined, undefined, undefined, undefined, undefined, undefined, prisma);
  async function input(body: string, adId?: string) {
    const id = "message-" + events.length;
    await accept.messageForAuthenticatedConfig({ merchantId, id: "config", enabled: true, status: "ACTIVE",
      provider: "META_CLOUD", credentials: { phoneNumberId: "991" } } as never, "META", id,
    { body, fromNumber: "5511000000000", timestamp: timestamp + events.length * 1000, messageType: "text",
      providerTimestampVerified: true, ...(adId ? { adReferral: { adId } } : {}) }, { provider: "META_CLOUD", accountId: "991" });
    const event = events.at(-1)!;
    return { ...event.payload as IncomingMessageInput, inboxClaim: { ...event, id, leaseToken: "local-lease", attempts: 1 } };
  }
  return { prisma, sql, input, session, execute: (message: IncomingMessageInput) => handler.execute(message),
    project: () => projector.apply(merchantId) };
}

test("Zyon_FUN_02", async t => {
  const f = await setup(t);
  const first = await f.input("Quero comprar uma camisa");
  await f.execute(first);
  await f.execute(first);
  await f.project();
  const rows = await f.prisma.salesJourney.findMany({ include: { bindings: true } });
  assert.equal(rows.length, 1);
  const [entry] = rows;
  assert.deepEqual([entry.merchantId, entry.entryChannel, entry.enteredAt, entry.checkoutStartedAt, entry.cartAddedAt],
    [merchantId, "whatsapp", new Date(timestamp), null, null]);
  assert.ok(entry.bindings.some(b => b.sessionKind === "conversation" && b.sessionId === "origin"));
  assert.equal(await f.prisma.salesJourneyEvent.count(), 1);
  assert.equal(await f.prisma.storefrontCart.count(), 0);

  for (const [index, text] of ["Quero comprar duas camisas, mas não tenho cadastro.",
    "Não tenho cadastro e quero comprar uma jaqueta"].entries()) {
    f.session.conversationState!.conversationId = "new-buyer-" + index;
    await f.execute(await f.input(text));
    await f.project();
    assert.equal(await f.prisma.salesJourney.count({ where: { entryChannel: "whatsapp" } }), 2 + index);
  }
});

test("Zyon_FUN_03", async t => {
  const f = await setup(t);
  for (const body of ["Oi", "Quero falar com o suporte", "Rastrear meu pedido", "Trocar o produto comprado", "Recibo", "Não quero comprar",
    "Qual o valor que paguei na compra de ontem?", "Qual o preço do pedido anterior?",
    "Não tenho interesse em encomendar", "Não quero mais comprar esse produto"]) {
    await f.execute(await f.input(body));
  }
  f.session.postSaleContext = { orderId: "order", stage: "awaiting_nps" } as never;
  await f.execute(await f.input("Quero comprar"));
  await f.project();
  assert.equal(await f.prisma.salesJourneyEvent.count(), 0);
  assert.equal(await f.prisma.salesJourney.count(), 0);
  assert.equal(await f.prisma.outboxMessage.count(), 0);
});

test("Zyon_ADS_01", async t => {
  const f = await setup(t);
  const first = await f.input("Olá", "504");
  await f.execute(first);
  await f.execute(first);
  await f.project();
  const referrals = await f.prisma.salesJourneyEvent.findMany({ where: { stage: "ad_referral" } });
  assert.equal(referrals.length, 1);
  assert.deepEqual([referrals[0].merchantId, referrals[0].channel, referrals[0].sessionId, referrals[0].referralAdId,
    referrals[0].occurredAt], [merchantId, "whatsapp", "origin", "504", new Date(timestamp)]);
  assert.equal(await f.prisma.salesJourney.count(), 0);
  await f.execute(await f.input("Quero ver os produtos"));
  await f.project();
  const row = await f.prisma.salesJourney.findFirstOrThrow({ include: { bindings: true } });
  assert.ok(row.bindings.some(b => b.sessionKind === "conversation" && b.sessionId === referrals[0].sessionId));
  assert.deepEqual([row.entryChannel, row.enteredAt, row.entryAdId, row.checkoutStartedAt],
    ["whatsapp", new Date(timestamp + 1000), null, null]);
  await f.sql.query("DELETE FROM whatsapp_sessions WHERE id='wa'");
  assert.equal(await f.prisma.salesJourneyEvent.count(), 0);
  assert.equal(await f.prisma.salesJourney.count(), 0);
});

test("cross-store, ignored and modified envelopes cannot supply commercial or ad evidence", async t => {
  const f = await setup(t);
  const message = await f.input("Quero comprar");
  await f.execute({ ...message, adReferral: { adId: "501" } });
  await f.execute({ ...message, inboxClaim: { ...message.inboxClaim, merchantId: "store-b" } });
  await f.execute({ ...message, inboxClaim: { ...message.inboxClaim, kind: "status" } });
  await f.execute({ ...message, inboxClaim: undefined });
  await f.execute({ ...message, inboxClaim: { ...message.inboxClaim, payload: { ...message.inboxClaim.payload, ignored: true } } });
  assert.equal(await f.prisma.salesJourneyEvent.count(), 0);
});

test("a failed entry rolls back the referral before retry, and a new conversation stays independent", async t => {
  const f = await setup(t);
  const first = await f.input("Quero comprar", "500");
  await f.sql.query("ALTER TABLE sales_journey_events ADD CONSTRAINT reject_entry CHECK(stage <> 'entry')");
  await assert.rejects(f.execute(first), /reject_entry/);
  assert.equal(await f.prisma.salesJourneyEvent.count(), 0);
  await f.sql.query("ALTER TABLE sales_journey_events DROP CONSTRAINT reject_entry");
  await f.execute(first);
  f.session.conversationState!.conversationId = "renewed";
  await f.execute(await f.input("Ver produtos"));
  await f.project();
  assert.equal(await f.prisma.salesJourney.count(), 2);
  assert.equal(await f.prisma.salesJourneyEvent.count({ where: { sessionId: "renewed", stage: "ad_referral" } }), 0);
});
