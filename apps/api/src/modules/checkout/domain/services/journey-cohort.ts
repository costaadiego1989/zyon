interface CohortJourney {
  id: string;
  enteredAt: Date;
  purchases: readonly { orderId: string; paidAt: Date }[];
}

function instant(value: Date): number {
  if (!Number.isFinite(value.getTime())) throw new Error("journey_date");
  return value.getTime();
}

/** Reconciled orders are unique within the merchant, even while ad verification is pending. */
export function journeyCohort(
  rows: readonly CohortJourney[],
  range: { from: Date; to: Date },
  now: Date,
) {
  const from = instant(range.from);
  const to = instant(range.to);
  const asOf = instant(now);
  if (from > to) throw new Error("journey_range");
  const windowHours = 168;
  const journeys = new Set<string>();
  const converted = new Set<string>();
  const orders = new Set<string>();
  let partial = false;

  for (const { id, enteredAt, purchases } of rows) {
    if (!id.trim()) throw new Error("journey_id");
    const start = instant(enteredAt);
    if (start < from || start > to || start > asOf) continue;
    journeys.add(id);
    const end = start + windowHours * 3600000;
    if (end > asOf) partial = true;
    for (const { orderId, paidAt } of purchases) {
      if (!orderId.trim()) throw new Error("journey_id");
      const paid = instant(paidAt);
      if (paid >= start && paid <= end && paid <= asOf) {
        converted.add(id);
        orders.add(orderId);
      }
    }
  }

  return {
    windowHours, partial, totalJourneys: journeys.size, convertedJourneys: converted.size,
    paidOrders: orders.size, conversionPercent: journeys.size ? 100 * converted.size / journeys.size : null,
  };
}
