import { Inject, Injectable } from "@nestjs/common";
import {
  ANALYTICS_REPOSITORY_PORT,
  type ConversionQuery,
  type PrismaAnalyticsRepository,
} from "../../infrastructure/repositories/prisma-analytics.repository.js";

type Sessions = Awaited<ReturnType<PrismaAnalyticsRepository["conversion"]>>;
const stages: Record<string, string> = {
  cart_viewed: "cart",
  product_viewed: "cart",
  shipping_calculated: "shipping",
  shipping_option_selected: "shipping",
  shipping_objection_detected: "shipping",
  payment_method_selected: "payment",
  payment_failed: "payment",
  auth_phone_submitted: "identity",
  auth_phone_verified: "identity",
  auth_identity_confirmed: "identity",
  auth_registration_completed: "identity",
  login_completed: "identity",
};

export function conversionReport(rows: Sessions) {
  const sessions = new Map(rows.map((s) => [s.sessionId, s]));
  const orders = new Map<string, Sessions[number]["orders"][number]>();
  const abandonment: Record<string, number> = {};
  let exposed = 0,
    accepted = 0,
    declined = 0,
    converted = 0;
  for (const s of sessions.values()) {
    const offers = new Set(s.exposed);
    exposed += offers.size;
    accepted += new Set(s.accepted.filter((id) => offers.has(id))).size;
    declined += new Set(s.declined.filter((id) => offers.has(id))).size;
    if (s.orders.length) {
      converted++;
      for (const order of s.orders) orders.set(order.id, order);
    } else if (!s.events.includes("order_completed")) {
      let stage: string = s.stage;
      let closed = false;
      for (const event of s.events) {
        if (stages[event]) {
          stage = stages[event];
          closed = false;
        }
        if (event === "checkout_abandoned") closed = true;
      }
      if (closed) abandonment[stage] = (abandonment[stage] ?? 0) + 1;
    }
  }
  let paidCents = 0,
    attributedCents = 0,
    discountCents = 0,
    beforeCents = 0,
    known = orders.size > 0;
  for (const o of orders.values()) {
    paidCents += o.paidCents;
    attributedCents += o.attributedCents;
    discountCents += Math.max(
      0,
      o.grossCents - Math.max(0, o.paidCents - o.shippingCents)
    );
    if (o.costCents == null) known = false;
    else beforeCents += o.grossCents - o.costCents;
  }
  return {
    sessions: sessions.size,
    converted,
    orders: orders.size,
    exposed,
    accepted,
    declined,
    paidCents,
    attributedCents,
    discountCents,
    abandonment,
    acceptanceRate: exposed ? accepted / exposed : null,
    conversionRate: sessions.size ? converted / sessions.size : null,
    averageCents: orders.size ? Math.round(paidCents / orders.size) : null,
    margin: known
      ? {
          beforeCents,
          afterCents: beforeCents - discountCents,
          impactCents: -discountCents,
        }
      : null,
  };
}
@Injectable()
export class GetCheckoutConversionUseCase {
  constructor(
    @Inject(ANALYTICS_REPOSITORY_PORT)
    private readonly repo: Pick<PrismaAnalyticsRepository, "conversion">
  ) {}
  async execute(merchantId: string, query: ConversionQuery) {
    return conversionReport(await this.repo.conversion(merchantId, query));
  }
}
