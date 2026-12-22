import assert from "node:assert/strict";
import { test } from "node:test";
import { journeyDatabase } from "../../__tests__/journey-database.js";
import { appendJourneyEvent, rejectJourneyOrigin, type JourneyEvidence } from "./journey-event-writer.js";

const merchantId = "store-a";
const occurredAt = new Date("2026-12-21T02:00:00.003Z");
const entry: JourneyEvidence = {
  merchantId, sourceKey: "inbound-secret", stage: "entry", channel: "whatsapp", occurredAt,
  session: { merchantId, sessionKind: "conversation", sessionId: "conversation-a", revision: 0 }
};

test("Zyon_ADS_08", async t => {
  const { prisma } = await journeyDatabase(t);
  const append = (event: JourneyEvidence) => prisma.$transaction(tx => appendJourneyEvent(tx, event));
  await Promise.all([append(entry), append(entry), append(entry)]);
  await append({ ...entry, occurredAt: new Date("2026-12-22T00:00:00Z") });
  const events = await prisma.salesJourneyEvent.findMany();
  assert.equal(events.length, 1);
  const [{ eventId }] = events;
  assert.deepEqual(events[0], {
    merchantId, eventId, occurredAt, sequence: events[0].sequence, stage: "entry", channel: "whatsapp",
    sessionKind: "conversation", sessionId: "conversation-a", revision: 0, orderId: null, parentKind: null,
    parentSessionId: null, parentRevision: null, appliedAt: null, expiresAt: null, referralAdId: null, whatsappSessionId: null,
    adOrigin: null, adStatus: null, adRetryAt: null
  });
  const rows = await prisma.outboxMessage.findMany({
    select: { eventId: true, merchantId: true, occurredAt: true, eventType: true, payload: true }
  });
  assert.deepEqual(rows, [{ eventId, merchantId, occurredAt, eventType: "checkout.journey.recorded", payload: {} }]);
  assert.doesNotMatch(JSON.stringify(rows), /inbound-secret|conversation-a/);
  await append({ ...entry, merchantId: "store-b", session: { ...entry.session, merchantId: "store-b" } });
  assert.equal(await prisma.outboxMessage.count(), 2);
  assert.equal(await prisma.salesJourneyEvent.count({ where: { merchantId: "store-b" } }), 1);
});

test("an aborted operation leaves no source record, evidence or outbox delivery", async t => {
  const { prisma } = await journeyDatabase(t);
  await assert.rejects(prisma.$transaction(async tx => {
    await tx.metaAdsAgentRecord.create({ data: { merchantId, key: "trigger", kind: "attribution", payload: {} } });
    await appendJourneyEvent(tx, entry);
    throw new Error("aborted_operation");
  }), /aborted_operation/);
  assert.equal(await prisma.metaAdsAgentRecord.count(), 0);
  assert.equal(await prisma.salesJourneyEvent.count(), 0);
  assert.equal(await prisma.outboxMessage.count(), 0);
});

test("Zyon_SAFE_10", async t => {
  const { prisma } = await journeyDatabase(t);
  const invalid = { ...entry, message: "private body", session: { ...entry.session, merchantId: "store-b" } };
  await prisma.$transaction(async tx => {
    await appendJourneyEvent(tx, invalid);
    await appendJourneyEvent(tx, invalid);
    await rejectJourneyOrigin(tx, merchantId, "storefront", "invalid_origin");
  });
  const reasons = await prisma.salesJourneyRejection.findMany({ orderBy: { channel: "asc" } });
  assert.deepEqual(reasons, [
    { merchantId, channel: "storefront", reason: "invalid_origin", count: 1 },
    { merchantId, channel: "whatsapp", reason: "invalid_binding", count: 2 }
  ]);
  assert.equal(await prisma.salesJourneyEvent.count(), 0);
  assert.equal(await prisma.outboxMessage.count(), 0);
});

test("invalid timestamps, missing purchase identity and malformed source keys never enter the queue", async t => {
  const { prisma } = await journeyDatabase(t);
  await prisma.$transaction(async tx => {
    await appendJourneyEvent(tx, { ...entry, occurredAt: new Date("invalid") });
    await appendJourneyEvent(tx, { ...entry, stage: "payment_confirmed" });
    await appendJourneyEvent(tx, { ...entry, sourceKey: "" });
  });
  assert.deepEqual(await prisma.salesJourneyRejection.findMany(), [
    { merchantId, channel: "whatsapp", reason: "invalid_event", count: 3 }
  ]);
  assert.equal(await prisma.outboxMessage.count(), 0);
});
