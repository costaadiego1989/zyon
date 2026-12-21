import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { appendOutboxInTransaction } from "../messaging/infrastructure/append-outbox-in-transaction.js";

export function journeyDigest(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

// Multiple producers may write concurrently. Deletion obtains the exclusive lock
// before erasing source evidence and preventing subsequent redelivery.
export async function lockJourneyScope(tx: Prisma.TransactionClient, merchantId: string, mode: "shared" | "exclusive") {
  const key = JSON.stringify(["sales-journey", merchantId]);
  if (mode === "shared") {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock_shared(hashtextextended(${key}, 0))::text`;
  } else {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))::text`;
  }
}

export async function persistJourneyEvent(
  tx: Prisma.TransactionClient, sourceKey: string, sources: string[],
  data: Omit<Prisma.SalesJourneyEventCreateManyInput, "eventId" | "sequence" | "appliedAt">
): Promise<void> {
  const { merchantId } = data;
  const eventId = "journey_" + journeyDigest(JSON.stringify([merchantId, sourceKey]));
  await lockJourneyScope(tx, merchantId, "shared");
  const excluded = await tx.salesJourneyExclusion.findFirst({
    where: { merchantId, sourceHash: { in: sources.map(journeyDigest) } }
  });
  if (excluded) return;
  const inserted = await tx.salesJourneyEvent.createMany({ data: [{ ...data, eventId }], skipDuplicates: true });
  if (!inserted.count) return;
  // The outbox only notifies the projector. No session or click identifiers
  // survive in copies retained by the dispatcher.
  await appendOutboxInTransaction(tx, {
    event_id: eventId, merchant_id: merchantId, event_type: "checkout.journey.recorded", schema_version: 1,
    occurred_at: new Date(data.occurredAt).toISOString(), producer: "checkout",
    correlation_id: eventId, causation_id: eventId, payload: {}
  });
}
