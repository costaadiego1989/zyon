import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { PrismaClient } from "@prisma/client";
import { FinanceDashboardUseCase } from "./finance-dashboard.use-case.js";

type DecimalValue = { toNumber(): number };

const decimal = (value: number): DecimalValue => ({ toNumber: () => value });

describe("FinanceDashboardUseCase", () => {
  it("separates completed sales from confirmed refunds and never crosses merchants", async () => {
    const prisma = new FinancePrismaStub();
    const finance = new FinanceDashboardUseCase(prisma as unknown as PrismaClient);

    const summary = await finance.summary("merchant_a", { from: "2026-09-01", to: "2026-09-10" });

    assert.deepEqual(summary.metrics, {
      completed_orders_gross_brl: 149.9,
      completed_orders: 2,
      average_completed_order_value_brl: 74.95,
      refunds_confirmed_brl: 105.99,
    });
    assert.deepEqual(summary.payment_methods, [
      { method: "PIX", completed_orders_gross_brl: 100, orders: 1 },
      { method: "Cartão", completed_orders_gross_brl: 49.9, orders: 1 },
    ]);
    assert.deepEqual(summary.series, [
      { date: "2026-09-03", completed_orders_gross_brl: 100, refunds_brl: 0 },
      { date: "2026-09-04", completed_orders_gross_brl: 49.9, refunds_brl: 0 },
      { date: "2026-09-05", completed_orders_gross_brl: 0, refunds_brl: 25.99 },
      { date: "2026-09-06", completed_orders_gross_brl: 0, refunds_brl: 80 },
    ]);
    assert.match(summary.scope_note, /não representam saldo liquidado, valor disponível ou repasse confirmado/i);

    const transactions = await finance.transactions("merchant_a", {
      from: "2026-09-01",
      to: "2026-09-10",
      page: 1,
      limit: 2,
    });
    assert.equal(transactions.total, 4);
    assert.equal(transactions.items.length, 2);
    assert.equal(transactions.items[0]?.kind, "refund");
    assert.equal(transactions.items[0]?.amount_brl, -80);

    const cardTransactions = await finance.transactions("merchant_a", {
      from: "2026-09-01",
      to: "2026-09-10",
      page: 1,
      limit: 10,
      method: "Cartão",
    });
    assert.equal(cardTransactions.total, 2);

    const csv = await finance.exportCsv("merchant_a", {
      from: "2026-09-01",
      to: "2026-09-10",
      type: "sale",
      method: "card",
    });
    assert.match(csv, /ORDER-049/);
    assert.doesNotMatch(csv, /'=ORDER-100|ORDER-080|ORD-CANCELLED|ORDER-OTHER/);
    assert.equal(prisma.merchantIds.every((merchantId) => merchantId === "merchant_a"), true);
  });

  it("exports negative refunds as numeric CSV cells while protecting untrusted references", async () => {
    const prisma = new FinancePrismaStub();
    const finance = new FinanceDashboardUseCase(prisma as unknown as PrismaClient);

    const csv = await finance.exportCsv("merchant_a", {
      from: "2026-09-01",
      to: "2026-09-10",
      type: "refund",
    });

    assert.match(csv, /;'=ORDER-100;PIX;-25,99;COMPLETED;/);
    assert.doesNotMatch(csv, /;'-25,99;/);
  });

  it("rejects invalid periods before querying financial data", async () => {
    const prisma = new FinancePrismaStub();
    const finance = new FinanceDashboardUseCase(prisma as unknown as PrismaClient);

    await assert.rejects(
      finance.summary("merchant_a", { from: "2025-01-01", to: "2026-09-01" }),
      /finance_period_too_large/,
    );
    assert.equal(prisma.merchantIds.length, 0);
  });

  it("lists delayed payouts only for the authenticated merchant", async () => {
    const prisma = new FinancePrismaStub();
    const finance = new FinanceDashboardUseCase(prisma as unknown as PrismaClient);

    const result = await finance.merchantPayouts("merchant_a");

    assert.equal(result.items.length, 1);
    assert.deepEqual(result.items[0], {
      id: "hold_a",
      order_id: "order_a",
      payment_intent_id: "payment_a",
      provider: "asaas",
      status: "payout_submitted",
      amount_brl: 98.5,
      eligible_at: "2026-09-15T12:00:00.000Z",
      submitted_at: "2026-09-15T12:01:00.000Z",
      confirmed_at: null,
      provider_transfer_id: "transfer_a",
      failure_code: null,
    });
    assert.match(result.scope_note, /só é considerado confirmado/i);
  });
});

class FinancePrismaStub {
  readonly merchantIds: string[] = [];

  readonly completedOrder = {
    findMany: async ({ where }: { where: any }) => {
      this.merchantIds.push(where.merchantId);
      return orders
        .filter((order) => order.merchantId === where.merchantId)
        .filter((order) => !where.completedAt || (order.completedAt >= where.completedAt.gte && order.completedAt < where.completedAt.lt))
        .filter((order) => !where.sessionId || where.sessionId.in.includes(order.sessionId))
        .filter((order) => !where.status.notIn.includes(order.status));
    },
  };

  readonly returnRefund = {
    findMany: async ({ where }: { where: any }) => {
      this.merchantIds.push(where.return.merchantId);
      return refunds
        .filter((refund) => refund.return.merchantId === where.return.merchantId)
        .filter((refund) => refund.status === where.status)
        .filter((refund) => refund.processedAt && refund.processedAt >= where.processedAt.gte && refund.processedAt < where.processedAt.lt);
    },
  };

  readonly paymentIntent = {
    findMany: async ({ where }: { where: any }) => {
      this.merchantIds.push(where.merchantId);
      if (where.status === "refunded") {
        return payments
          .filter((payment) => payment.merchantId === where.merchantId)
          .filter((payment) => payment.status === where.status)
          .filter((payment) => payment.updatedAt >= where.updatedAt.gte && payment.updatedAt < where.updatedAt.lt);
      }
      const ids = new Set<string>();
      const sessions = new Set<string>();
      for (const clause of where.OR ?? []) {
        for (const id of clause.id?.in ?? []) ids.add(id);
        for (const sessionId of clause.sessionId?.in ?? []) sessions.add(sessionId);
      }
      return payments.filter(
        (payment) =>
          payment.merchantId === where.merchantId &&
          (ids.has(payment.id) || sessions.has(payment.sessionId)),
      );
    },
  };

  readonly paymentHold = {
    findMany: async ({ where }: { where: any }) => {
      this.merchantIds.push(where.merchantId);
      return paymentHolds.filter((hold) => hold.merchantId === where.merchantId);
    },
  };
}

const orders = [
  { id: "order_pix", merchantId: "merchant_a", sessionId: "session_pix", externalOrderId: "=ORDER-100", orderTotal: decimal(100), currency: "BRL", status: "approved", completedAt: new Date("2026-09-03T15:00:00.000Z") },
  { id: "order_card", merchantId: "merchant_a", sessionId: "session_card", externalOrderId: "ORDER-049", orderTotal: decimal(49.9), currency: "BRL", status: "approved", completedAt: new Date("2026-09-04T15:00:00.000Z") },
  { id: "order_cancelled", merchantId: "merchant_a", sessionId: "session_cancelled", externalOrderId: "ORD-CANCELLED", orderTotal: decimal(900), currency: "BRL", status: "cancelled", completedAt: new Date("2026-09-05T15:00:00.000Z") },
  { id: "order_usd", merchantId: "merchant_a", sessionId: "session_usd", externalOrderId: "ORDER-USD", orderTotal: decimal(1), currency: "USD", status: "approved", completedAt: new Date("2026-09-05T15:00:00.000Z") },
  { id: "order_other", merchantId: "merchant_b", sessionId: "session_other", externalOrderId: "ORDER-OTHER", orderTotal: decimal(500), currency: "BRL", status: "approved", completedAt: new Date("2026-09-05T15:00:00.000Z") },
  { id: "order_provider_refund", merchantId: "merchant_a", sessionId: "session_provider_refund", externalOrderId: "ORDER-080", orderTotal: decimal(80), currency: "BRL", status: "approved", completedAt: new Date("2026-08-25T15:00:00.000Z") },
];

const refunds = [
  { id: "refund_pix", paymentIntentId: "payment_pix", amountInCents: 2599, status: "COMPLETED", processedAt: new Date("2026-09-05T15:00:00.000Z"), return: { merchantId: "merchant_a", orderId: "=ORDER-100" } },
  { id: "refund_pending", paymentIntentId: "payment_card", amountInCents: 4990, status: "PENDING", processedAt: new Date("2026-09-05T15:00:00.000Z"), return: { merchantId: "merchant_a", orderId: "ORDER-049" } },
  { id: "refund_other", paymentIntentId: "payment_other", amountInCents: 1000, status: "COMPLETED", processedAt: new Date("2026-09-05T15:00:00.000Z"), return: { merchantId: "merchant_b", orderId: "ORDER-OTHER" } },
];

const payments = [
  { id: "payment_pix", merchantId: "merchant_a", sessionId: "session_pix", method: "pix", status: "approved", updatedAt: new Date("2026-09-03T15:00:00.000Z") },
  { id: "payment_card", merchantId: "merchant_a", sessionId: "session_card", method: "credit_card", status: "approved", updatedAt: new Date("2026-09-04T15:00:00.000Z") },
  { id: "payment_other", merchantId: "merchant_b", sessionId: "session_other", method: "pix", status: "approved", updatedAt: new Date("2026-09-05T15:00:00.000Z") },
  { id: "payment_provider_refund", merchantId: "merchant_a", sessionId: "session_provider_refund", method: "card", status: "refunded", updatedAt: new Date("2026-09-06T15:00:00.000Z") },
];

const paymentHolds = [
  {
    id: "hold_a", merchantId: "merchant_a", orderId: "order_a", paymentIntentId: "payment_a", provider: "asaas", status: "payout_submitted", merchantNetCents: 9850,
    holdUntil: new Date("2026-09-15T12:00:00.000Z"), payoutAttemptedAt: new Date("2026-09-15T12:01:00.000Z"), payoutConfirmedAt: null, payoutProviderTransferId: "transfer_a", failureCode: null,
  },
  {
    id: "hold_b", merchantId: "merchant_b", orderId: "order_b", paymentIntentId: "payment_b", provider: "asaas", status: "released", merchantNetCents: 100,
    holdUntil: new Date("2026-09-15T12:00:00.000Z"), payoutAttemptedAt: null, payoutConfirmedAt: null, payoutProviderTransferId: null, failureCode: null,
  },
];

it("FIN-02 FIN-04 FIN-05 compares equal civil periods and keeps zero denominator unavailable", async () => {
  const finance = new FinanceDashboardUseCase(new FinancePrismaStub() as unknown as PrismaClient);
  const {comparison} = await finance.summary("merchant_a", {from:"2026-09-01",to:"2026-09-10"});
  assert.equal(comparison.current.net_brl,43.91);
  assert.equal(comparison.previous.period.from,"2026-08-22");
  assert.equal(comparison.previous.period.to,"2026-08-31");
  assert.equal(comparison.current.series.length,10);
  assert.equal(comparison.previous.series.length,10);
  assert.equal(comparison.previous.net_brl,80);
  assert.equal(comparison.change_percent,-45.1125);
  const empty = await finance.summary("merchant_a", {from:"2026-08-25",to:"2026-08-25"});
  assert.equal(empty.comparison.change_percent,null);
  const next = await finance.summary("merchant_a", {from:"2026-09-11",to:"2026-09-20"});
  assert.equal(next.comparison.change_percent,-100);
  assert.equal(next.comparison.change_brl,-43.91);
});

it("FIN-01 FIN-03 FIN-06 FIN-07 sales and settlements share store and civil boundaries", async () => {
  const db = Object.assign(new FinancePrismaStub(), {merchant:{findUnique:async()=>({createdAt:new Date("2026-07-01")})}});
  const service = new FinanceDashboardUseCase(db as unknown as PrismaClient, async (_,shop,start,end) => {
    assert.equal(shop,"merchant_a");
    assert.equal(start.toISOString(),"2026-09-01T03:00:00.000Z");
    assert.equal(end.toISOString(),"2026-09-11T03:00:00.000Z");
    return {items:[],received_brl:80,platform_fee_brl:null,provider_fee_brl:null,pending_brl:null};
  });
  const result = await service.summary("merchant_a",{from:"2026-09-01",to:"2026-09-10"});
  assert.equal(result.cash?.received_brl,80);
  assert.equal(result.cash?.provider_fee_brl,null);
  assert.equal(result.projections?.month?.realized_brl,149.9);
  assert.equal(result.projections?.month?.closing_brl,449.7);
});
