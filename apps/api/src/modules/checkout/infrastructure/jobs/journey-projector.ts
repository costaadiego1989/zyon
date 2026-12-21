import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import type { Prisma, PrismaClient, SalesJourneyBinding, SalesJourneyEvent } from "@prisma/client";
import { DOMAIN_EVENT_BUS, type DomainEventBus } from "../../../../shared/events/domain-event-bus.port.js";
import { lockJourneyScope } from "../../../../shared/persistence/journey-event.js";
import { PRISMA_CLIENT } from "../../../../shared/persistence/persistence.module.js";
import { refreshEntryAds } from "../../application/services/journey-origin.js";
import { rejectJourneyOrigin } from "../../application/services/journey-event-writer.js";
import { resolve, type JourneyBinding, type JourneySession } from "../../domain/services/journey-link.js";

type Transaction = Prisma.TransactionClient;
type SessionColumns = Omit<SalesJourneyBinding, "journeyId">;

function binding(row: SessionColumns): JourneyBinding {
  const { merchantId, sessionKind, sessionId, revision, parentKind, parentSessionId, parentRevision } = row;
  const child = { merchantId, sessionKind: sessionKind as JourneySession["sessionKind"], sessionId, revision };
  if (!parentKind || !parentSessionId || parentRevision === null) return child;
  return { ...child, serverParent: { merchantId, sessionKind: parentKind as JourneySession["sessionKind"],
    sessionId: parentSessionId, revision: parentRevision } };
}

function first(dates: (Date | null)[]): Date | null {
  return dates.reduce<Date | null>((earliest, date) => date && (!earliest || date < earliest) ? date : earliest, null);
}

export async function projectJourneyEvent(tx: Transaction, event: SalesJourneyEvent, processedAt: Date): Promise<void> {
  const { merchantId, sessionKind, sessionId, revision, stage, channel, occurredAt, sequence } = event;
  // Referrals can precede intent. Refund reconciliation neither starts
  // a new journey nor changes the confirmed payment or buyer activity.
  if (stage === "ad_referral" || stage === "store_referral" || stage === "refund_confirmed") return;
  if (event.orderId) {
    const previous = await tx.salesJourneyPurchase.findUnique({
      where: { merchantId_orderId: { merchantId, orderId: event.orderId } }
    });
    if (previous) return;
  }
  const current = binding(event);
  const sessions = [{ sessionKind, sessionId, revision }];
  const parent = current.serverParent;
  if (parent) sessions.push({ sessionKind: parent.sessionKind, sessionId: parent.sessionId, revision: parent.revision });
  const rows = await tx.salesJourney.findMany({
    where: { merchantId, bindings: { some: { OR: sessions } } }, include: { bindings: true },
    orderBy: [{ enteredAt: "asc" }, { entrySequence: "asc" }]
  });
  try {
    resolve(merchantId, [current, ...rows.flatMap(row => row.bindings.map(binding))]);
  } catch {
    return rejectJourneyOrigin(tx, merchantId, channel === "storefront" || channel === "whatsapp" ? channel : null, "invalid_binding");
  }

  const [earliest, ...merged] = rows;
  const replacesEntry = !earliest || occurredAt < earliest.enteredAt
    || (occurredAt.getTime() === earliest.enteredAt.getTime() && sequence < earliest.entrySequence);
  const observed = (name: string) => stage === name ? occurredAt : null;
  const summary = {
    processedAt,
    productViewedAt: first([observed("product_viewed"), ...rows.map(row => row.productViewedAt)]),
    cartAddedAt: first([observed("cart_added"), ...rows.map(row => row.cartAddedAt)]),
    checkoutStartedAt: first([observed("checkout_started"), ...rows.map(row => row.checkoutStartedAt)]),
    paymentSelectedAt: first([observed("payment_selected"), ...rows.map(row => row.paymentSelectedAt)]),
    paymentConfirmedAt: first([observed("payment_confirmed"), ...rows.map(row => row.paymentConfirmedAt)]),
    lastActivityAt: new Date(Math.max(occurredAt.getTime(), ...rows.map(row => row.lastActivityAt.getTime())))
  };
  const entry = { enteredAt: occurredAt, entryChannel: channel, entrySequence: sequence,
    entryCampaignId: null, entryAdId: null, entryTouchId: null };
  const journey = earliest
    ? await tx.salesJourney.update({ where: { merchantId_id: { merchantId, id: earliest.id } },
      data: { ...summary, ...(replacesEntry ? entry : {}) } })
    : await tx.salesJourney.create({ data: { merchantId, ...summary, ...entry } });
  const journeyId = journey.id;

  for (const previous of merged) {
    const where = { merchantId, journeyId: previous.id };
    await tx.salesJourneyBinding.updateMany({ where, data: { journeyId } });
    await tx.salesJourneyPurchase.updateMany({ where, data: { journeyId } });
    await tx.salesJourney.delete({ where: { merchantId_id: { merchantId, id: previous.id } } });
  }
  await tx.salesJourneyBinding.createMany({ data: sessions.map(ref => ({ merchantId, journeyId, ...ref })), skipDuplicates: true });
  if (parent) {
    await tx.salesJourneyBinding.update({
      where: { merchantId_sessionKind_sessionId_revision: { merchantId, sessionKind, sessionId, revision } },
      data: { parentKind: parent.sessionKind, parentSessionId: parent.sessionId, parentRevision: parent.revision }
    });
  }
  if (stage === "payment_confirmed" && event.orderId) {
    await tx.salesJourneyPurchase.createMany({
      data: [{ merchantId, orderId: event.orderId, journeyId, paidAt: occurredAt }], skipDuplicates: true
    });
  }
}

@Injectable()
export class JourneyProjector implements OnModuleInit {
  constructor(
    @Inject(PRISMA_CLIENT) private readonly db: PrismaClient,
    @Inject(DOMAIN_EVENT_BUS) private readonly bus: DomainEventBus
  ) {}

  onModuleInit(): void {
    this.bus.subscribe("checkout.journey.recorded", event => this.apply(event.merchantId), "checkout.JourneyProjector");
  }

  async apply(merchantId: string): Promise<void> {
    await this.db.$transaction(async tx => {
      // Batch delivery may arrive out of order. An unacknowledged row remains
      // eligible even when a later sequence has already committed.
      await lockJourneyScope(tx, merchantId, "exclusive");
      const events = await tx.salesJourneyEvent.findMany({
        where: { merchantId, appliedAt: null }, orderBy: { sequence: "asc" }, take: 16
      });
      if (!events.length) return;
      const processedAt = new Date();
      for (const event of events) await projectJourneyEvent(tx, event, processedAt);
      await refreshEntryAds(tx, merchantId, events);
      await tx.salesJourneyEvent.updateMany({
        where: { merchantId, eventId: { in: events.map(event => event.eventId) } }, data: { appliedAt: processedAt }
      });
      const previous = await tx.salesJourneyProgress.findUnique({ where: { merchantId } });
      const last = events[events.length - 1].sequence;
      const sequence = previous && previous.sequence > last ? previous.sequence : last;
      await tx.salesJourneyProgress.upsert({
        where: { merchantId }, create: { merchantId, sequence, processedAt }, update: { sequence, processedAt }
      });
    });
  }
}
