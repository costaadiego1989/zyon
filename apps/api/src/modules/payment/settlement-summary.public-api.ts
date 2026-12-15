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
    amount_brl: number;
  }> = [];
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
      if (cents === null || seen.has(key)) continue;
      seen.add(key);
      items.push({
        kind,
        date: date(row.confirmedAt),
        provider: row.provider,
        amount_brl: cents / 100,
      });
    }
  }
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
    const matches = items.filter((i) => i.kind === kind);
    return matches.length
      ? matches.reduce((sum, i) => sum + Math.round(i.amount_brl * 100), 0) /
          100
      : null;
  };
  const groups = new Map<string, (typeof items)[number]>();
  for (const item of items) {
    const key = JSON.stringify([item.provider, item.date, item.kind]);
    const earlier = groups.get(key);
    groups.set(key, {
      ...item,
      amount_brl:
        Math.round(((earlier?.amount_brl ?? 0) + item.amount_brl) * 100) / 100,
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
