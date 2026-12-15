import type { PrismaClient } from "@prisma/client";
type Settlement = {
  provider: string;
  paymentIntentId: string;
  confirmedAt: Date | null;
  confirmedMerchantNetCents: number | null;
  confirmedPlatformFeeCents: number | null;
  confirmedProviderFeeCents: number | null;
};
type Hold = {
  provider: string;
  paymentIntentId: string;
  holdUntil: Date | null;
  merchantNetCents: number;
  status: string;
};
export function settlementSummary(events: Settlement[], holds: Hold[]) {
  const seen = new Set<string>();
  const items: Array<{
    provider: string;
    date: string;
    kind: "received" | "provider_fee" | "platform_fee" | "pending";
    amount_brl: number | null;
  }> = [];
  const missing = new Map<string, (typeof items)[number]>();
  const date = (time: Date) =>
    new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" }).format(
      time
    );
  for (const row of events) {
    if (!row.confirmedAt) continue;
    for (const [kind, cents] of [
      ["received", row.confirmedMerchantNetCents],
      ["platform_fee", row.confirmedPlatformFeeCents],
      ["provider_fee", row.confirmedProviderFeeCents],
    ] as const) {
      const key = JSON.stringify([row.paymentIntentId, kind]);
      if (seen.has(key)) continue;
      const entry = { kind, date: date(row.confirmedAt), provider: row.provider };
      if (cents === null) {
        if (!missing.has(key)) missing.set(key, { ...entry, amount_brl: null });
        continue;
      }
      // A later observation may supply evidence missing from the first.
      missing.delete(key);
      seen.add(key);
      items.push({ ...entry, amount_brl: cents / 100 });
    }
  }
  for (const item of missing.values()) items.push(item);
  for (const hold of holds) {
    if (
      !hold.holdUntil ||
      !["held", "payout_ready", "payout_submitted"].includes(hold.status) ||
      seen.has(JSON.stringify([hold.paymentIntentId, "received"]))
    )
      continue;
    items.push({
      kind: "pending",
      date: date(hold.holdUntil),
      provider: hold.provider,
      amount_brl: hold.merchantNetCents / 100,
    });
  }
  const totals = (kind: (typeof items)[number]["kind"]) => {
    let total: number | null = null;
    for (const item of items) {
      if (item.kind !== kind) continue;
      if (item.amount_brl === null) return null;
      total = (total ?? 0) + Math.round(item.amount_brl * 100);
    }
    return total === null ? null : total / 100;
  };
  const groups = new Map<string, (typeof items)[number]>();
  for (const item of items) {
    const key = JSON.stringify([item.provider, item.date, item.kind]);
    const earlier = groups.get(key);
    groups.set(key, {
      ...item,
      amount_brl:
        earlier?.amount_brl === null || item.amount_brl === null
          ? null
          : Math.round(((earlier?.amount_brl ?? 0) + item.amount_brl) * 100) / 100,
    });
  }
  return {
    received_brl: totals("received"),
    pending_brl: totals("pending"),
    platform_fee_brl: totals("platform_fee"),
    provider_fee_brl: totals("provider_fee"),
    items: [...groups.values()].sort((a, b) => a.date.localeCompare(b.date)),
  };
}
export async function readSettlementSummary(
  db: PrismaClient,
  merchantId: string,
  start: Date,
  endExclusive: Date
) {
  const range = { gte: start, lt: endExclusive };
  const [events, holds] = await Promise.all([
    db.paymentSettlement.findMany({
      where: {
        merchantId,
        status: "confirmed",
        currency: "BRL",
        confirmedAt: range,
      },
      orderBy: { sequence: "desc" },
      select: {
        provider: true,
        paymentIntentId: true,
        confirmedAt: true,
        confirmedMerchantNetCents: true,
        confirmedPlatformFeeCents: true,
        confirmedProviderFeeCents: true,
      },
    }),
    db.paymentHold.findMany({
      where: {
        merchantId,
        holdUntil: range,
        payoutConfirmedAt: null,
        status: { in: ["held", "payout_ready", "payout_submitted"] },
      },
      select: {
        provider: true,
        paymentIntentId: true,
        status: true,
        merchantNetCents: true,
        holdUntil: true,
      },
    }),
  ]);
  return settlementSummary(events, holds);
}
