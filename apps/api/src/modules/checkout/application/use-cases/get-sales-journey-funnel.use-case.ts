import { Inject, Injectable } from "@nestjs/common";
import type { Prisma, PrismaClient } from "@prisma/client";
import { PRISMA_CLIENT } from "../../../../shared/persistence/persistence.module.js";
import { resolveFunnelRange } from "../../../../shared/analytics/funnel-range.js";
import { DASHBOARD_TIME_ZONE } from "../../../../shared/analytics/business-period.js";
import { journeyCohort } from "../../domain/services/journey-cohort.js";
import { journeyWhere, journeyOrigins } from "../services/journey-filters.js";
import { journeyCheckoutFacts } from "../services/journey-checkout-facts.js";

import type { JourneyFunnelFilters, SalesJourneyFunnel } from "@zyon/shared-types";

type Range = { from: Date; to: Date };
const selection = {
  id: true, enteredAt: true, entryChannel: true, productViewedAt: true, cartAddedAt: true,
  checkoutStartedAt: true, paymentSelectedAt: true, paymentConfirmedAt: true, lastActivityAt: true,
  purchases: { select: { orderId: true, paidAt: true } },
} as const;
type Journey = Prisma.SalesJourneyGetPayload<{ select: typeof selection }>;
type Row = Journey & { shipping: Date | null; coupon: Date | null; failed: Date | null;
  registered: boolean; recoverable: boolean; segment: string };

const stages = [
  ["entry", "Entrada", "enteredAt"], ["product_viewed", "Produto consultado", "productViewedAt"],
  ["cart_added", "Adição ao carrinho", "cartAddedAt"], ["checkout_started", "Checkout iniciado", "checkoutStartedAt"],
  ["payment_selected", "Pagamento selecionado", "paymentSelectedAt"],
  ["payment_confirmed", "Pagamento confirmado", "paymentConfirmedAt"],
] as const;
const checkoutStages = [
  stages[3], ["shipping_calculated", "Frete selecionado", "shipping"], stages[4], stages[5],
  ["coupon_applied", "Cupom aplicado", "coupon"], ["payment_failed", "Falha no pagamento", "failed"],
] as const;

function percent(n: number, total: number) {
  return total ? 100 * n / total : null;
}

function observed(rows: Row[], checkout = false) {
  const definitions = checkout ? checkoutStages : stages;
  const steps = definitions.map(([name, label, key]) => {
    const count = rows.filter(row => row[key]).length;
    return { name, label, count, percentage: percent(count, rows.length) };
  });
  // The coupon and failure are optional branches, not steps in the sequence.
  const transitions = definitions.slice(1, checkout ? 4 : undefined).map(([to, , end], i) => {
    const [from, , start] = definitions[i];
    let advanced = 0;
    let elapsed = 0;
    for (const row of rows) {
      const a = row[start], b = row[end];
      if (a && b && b >= a) {
        advanced++;
        elapsed += b.getTime() - a.getTime();
      }
    }
    const base = steps[i].count;
    return { from, to, advanced, rate: percent(advanced, base), dropOff: percent(base - advanced, base),
      avgTimeSeconds: advanced ? Math.round(elapsed / (1000 * advanced)) : null };
  });
  const losses = transitions.filter(item => item.dropOff && item.dropOff > 0);
  const bottleneck = losses.sort((a,b) => (b.dropOff ?? 0) - (a.dropOff ?? 0))[0] ?? null;
  return { steps, transitions, bottleneck };
}

function summary(rows: Row[], range: Range, now: Date) {
  const registrations = rows.filter(row => row.registered).length;
  const channels = { storefront: 0, whatsapp: 0, unknown: 0 };
  for (const { entryChannel } of rows) {
    channels[entryChannel === "storefront" || entryChannel === "whatsapp" ? entryChannel : "unknown"]++;
  }
  const checkout = rows.filter(row => row.checkoutStartedAt);
  return {
    ...journeyCohort(rows, range, now), ...observed(rows),
    period: { from: range.from.toISOString(), to: range.to.toISOString() },
    channels, unknownChannelLabel: "Canal não identificado",
    registrations, registrationPercent: percent(registrations, rows.length),
    checkout: { ...journeyCohort(checkout, range, now), ...observed(checkout, true) },
    abandonment: {
      inferredExits: rows.filter(row => row.cartAddedAt && !row.checkoutStartedAt && !row.paymentConfirmedAt).length,
      recoverableCarts: rows.filter(row => row.recoverable).length,
    },
  };
}

async function population(
  tx: Prisma.TransactionClient, merchantId: string, scope: Prisma.SalesJourneyWhereInput,
  range: Range, now: Date, breakdown: JourneyFunnelFilters["breakdown"], media: boolean,
) {
  const rows = await tx.salesJourney.findMany({
    where: { ...scope, enteredAt: { gte: range.from, lte: range.to > now ? now : range.to } }, select: selection,
  });
  const ids = rows.map(row => row.id);
  const facts = await journeyCheckoutFacts(tx, merchantId, ids, range.from, now, breakdown === "buyer_type");
  const unavailable = media && ids.length > 0 && (await tx.$queryRaw<{ missing: boolean }[]>`
    SELECT EXISTS (
      SELECT 1 FROM sales_journey_events e
      JOIN sales_journey_bindings b USING (merchant_id, session_kind, session_id, revision)
      WHERE e.merchant_id = ${merchantId} AND e.stage = 'ad_referral' AND e.ad_status = 'unavailable'
        AND b.journey_id = ANY(${ids}::text[])
    ) AS missing`)[0].missing;
  const data: Row[] = rows.map(row => {
    const detail = facts.get(row.id);
    let segment = "unknown";
    if (detail && breakdown === "buyer_type") segment = detail.returning ? "returning" : "new";
    if (breakdown === "device" && detail?.device) segment = detail.device;
    if (breakdown === "payment_method" && detail?.payment) segment = detail.payment === "card" ? "credit_card" : detail.payment;
    return {
      ...row, segment, registered: !!detail?.registered, shipping: detail?.shipping ?? null,
      coupon: detail?.coupon ?? null, failed: detail?.failed ?? null,
      recoverable: !!detail?.recoverable && !!row.cartAddedAt && !row.paymentConfirmedAt && !row.purchases.length
        && row.lastActivityAt.getTime() <= now.getTime() - 300000,
    };
  });
  const breakdowns: Record<string, ReturnType<typeof summary>> = {};
  if (breakdown && breakdown !== "none") {
    for (const group of new Set(data.map(row => row.segment))) {
      breakdowns[group] = summary(data.filter(row => row.segment === group), range, now);
    }
  }
  return { ...summary(data, range, now), breakdowns, ...(unavailable ? { adVerification: "unavailable" as const } : {}) };
}

async function historicalCoverage(tx: Prisma.TransactionClient, merchantId: string, range: Range) {
  const first = await tx.salesJourney.findFirst({
    where: { merchantId }, orderBy: { enteredAt: "asc" }, select: { enteredAt: true },
  });
  // Older telemetry lacks canonical identity. Preserve the legacy reports
  // independently so no historical session is silently promoted to a journey.
  const earlier = !first || first.enteredAt > range.from
    ? await tx.checkoutEvent.findFirst({
      where: { merchantId, occurredAt: { gte: range.from, lte: range.to, lt: first?.enteredAt } },
      select: { id: true },
    }) : null;
  const id = encodeURIComponent(merchantId);
  return {
    firstEntryAt: first?.enteredAt.toISOString() ?? null, hasEarlierHistory: !!earlier,
    legacyPaths: { checkout: "/checkout/funnel/" + id, storefront: "/storefront/funnel/" + id },
  };
}

@Injectable()
export class GetSalesJourneyFunnelUseCase {
  constructor(@Inject(PRISMA_CLIENT) private readonly prisma: PrismaClient) {}

  async execute(merchantId: string, filters: JourneyFunnelFilters = {}, media = false, now = new Date()): Promise<SalesJourneyFunnel> {
    const period = filters.period ?? "7d";
    const range = resolveFunnelRange(period, filters, now);
    const previousTo = range.from.getTime() - 1;
    const previousRange = { from: new Date(previousTo - (range.to.getTime() - range.from.getTime())), to: new Date(previousTo) };
    return this.prisma.$transaction(async tx => {
      const scope = await journeyWhere(tx, merchantId, filters, media);
      const progress = await tx.salesJourneyProgress.findUnique({ where: { merchantId }, select: { processedAt: true } });
      const current = await population(tx, merchantId, scope, range, now, filters.breakdown, media);
      const previous = filters.compare
        ? await population(tx, merchantId, scope, previousRange, now, filters.breakdown, media) : undefined;
      const origins = media ? await journeyOrigins(tx, merchantId) : undefined;
      return {
        ...current, previous, origins, timeZone: DASHBOARD_TIME_ZONE,
        coverage: await historicalCoverage(tx, merchantId, range),
        processedAt: progress?.processedAt.toISOString() ?? null,
        filters: { period, channel: "all" as const, breakdown: "none" as const, compare: false, ...filters },
      };
    }, { isolationLevel: "RepeatableRead" });
  }
}
