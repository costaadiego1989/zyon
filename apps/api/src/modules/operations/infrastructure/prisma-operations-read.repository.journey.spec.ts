import { test } from "node:test";
import assert from "node:assert/strict";
import { PrismaOperationsReadRepository } from "./prisma-operations-read.repository.js";

test("Orders list and detail use the original approval, not a later payment update", async () => {
  const row = { id: "o", merchantId: "m", sessionId: "s", orderTotal: 120, currency: "BRL",
    completedAt: new Date("2026-12-18T13:00:00Z"), session: { events: [], cart: {}, customer: null } };
  const approved = "2026-12-20T02:59:59.000Z";
  const payment = { id: "p", sessionId: "s", method: "pix", status: "approved", amountCents: 12000,
    currency: "BRL", updatedAt: new Date("2026-12-21T01:00:00Z"),
    statusHistory: [{status: "pending", occurredAt: row.completedAt.toISOString()},
      {status: "approved", occurredAt: approved}, {status: "approved", occurredAt: "2026-12-21T01:00:00Z"}] };
  const repo = new PrismaOperationsReadRepository({
    completedOrder: { findMany: async () => [row], findFirst: async () => row },
    paymentIntent: { findMany: async () => [payment] }, shipment: { findFirst: async () => null },
  } as never);
  const list = async () => (await repo.listOrders({merchantId: "m", limit: 5}))[0];
  assert.equal((await list()).paidAt, approved);
  assert.equal((await repo.getOrder("m", "o"))?.paidAt, approved);
  payment.statusHistory = [];
  assert.equal((await list()).paidAt, row.completedAt.toISOString());
  payment.status = "pending";
  assert.equal((await list()).paidAt, undefined);
});
