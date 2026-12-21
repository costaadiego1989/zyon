import assert from "node:assert/strict";
import type { Prisma } from "@prisma/client";

// For narrow unit-test transactions. Real writes, rollback and redelivery are
// covered against PostgreSQL by the matching journey integration tests.
export function journeyTransactionDouble() {
  const ids = new Set<string>();
  return {
    salesJourneyExclusion: { findFirst: async () => null },
    salesJourneyEvent: {
      async createMany({ data }: { data: Prisma.SalesJourneyEventCreateManyInput[] }) {
        const [event] = data;
        assert.ok(event?.merchantId && event.sessionId && event.stage);
        assert.match(event.eventId, /^journey_[a-f0-9]{64}$/);
        const count = ids.has(event.eventId) ? 0 : 1;
        ids.add(event.eventId);
        return { count };
      },
    },
    outboxMessage: {
      async upsert({ create }: { create: Prisma.OutboxMessageCreateInput }) {
        assert.ok(ids.has(create.eventId));
        assert.deepEqual(create.payload, {});
      },
    },
  };
}
