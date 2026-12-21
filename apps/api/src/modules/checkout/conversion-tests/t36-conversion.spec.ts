import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { conversionSession } from "./conversion-session.js";
import { CompleteOrderUseCase } from "../application/use-cases/complete-order.use-case.js";
import { PrismaCheckoutRepository } from "../infrastructure/prisma/prisma-checkout.repository.js";
import { PrismaPaymentApprovalReader } from "../infrastructure/adapters/prisma-payment-approval.reader.js";
import { ConversionResponseService } from "../application/services/conversion-response.service.js";
import { ConversionEventsService } from "../application/services/conversion-events.service.js";

async function purchase(t: TestContext, remove = false, failTelemetry = false) {
  const { db, scope, where } = await conversionSession(t);
  const events = new ConversionEventsService(db);
  await events.record(scope, "conversion_started", {
    channel: "storefront",
    strategy: "ticket",
    stage: "cart",
  });
  const base = { sku: "base", variantId: "v1", quantity: 1, price: 10, name: "Book" };
  const line = { sku: "pen", variantId: "v2", quantity: 1, price: 5, name: "Pen" };
  const cart = { currency: "BRL", items: [base, line], total: 15, currentDiscount: 1.5 };
  const offerId = "a".repeat(64);
  const action = {
    kind: "complement" as const,
    offerId,
    productId: "p",
    variantId: "v2",
    priceCents: 500,
    revision: "0",
    name: "Pen",
  };
  const response = new ConversionResponseService(
    db,
    { evaluate: async () => ({ strategy: "ticket", action }) },
    {
      async lock() {},
      async accept(tx) {
        await tx.checkoutSession.update({ where, data: { cart, version: { increment: 1 } } });
      },
    }
  );
  const args = { ...scope, channel: "storefront" as const, offerId, kind: action.kind, revision: "0" };
  await response.respond({ ...args, decision: "accept" });
  action.offerId = "b".repeat(64);
  action.revision = "1";
  await response.respond({ ...args, revision: "1", offerId: action.offerId, decision: "decline" });
  if (remove)
    await db.checkoutSession.update({
      where,
      data: { cart: { ...cart, total: 10, currentDiscount: 0, items: [base] } },
    });
  const total = remove ? 1000 : 1350;
  const id = crypto.randomUUID(),
    external_order_id = crypto.randomUUID();
  await db.paymentIntent.create({
    data: {
      ...scope,
      id,
      idempotencyKey: id,
      status: "approved",
      currency: "BRL",
      method: "pix",
      providerPaymentId: external_order_id,
      amountCents: total,
      approvedAmountCents: total,
      ...(failTelemetry && {
        amountBreakdown: {
          version: 1,
          currency: "BRL",
          itemsSubtotalCents: 1500,
          discountCents: 150,
          shippingCents: 0,
          platformFeeCents: 0,
          totalCents: 1350,
          cashbackEarningQuoteId: "earning",
        },
      }),
    },
  });
  const repo = new PrismaCheckoutRepository(db, false);
  const confirmedPayment = t.mock.fn(async () => {});
  const fail = t.mock.fn(async () => {
    throw Error("record unavailable");
  });
  const telemetry = failTelemetry
    ? (db.$extends({ query: { checkoutEvent: { createMany: fail } } }) as unknown as typeof db)
    : db;
  const useCase = new CompleteOrderUseCase(
    repo,
    repo,
    repo,
    undefined,
    undefined,
    undefined,
    undefined,
    repo,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    new PrismaPaymentApprovalReader(db),
    undefined,
    failTelemetry ? ({ confirmedPayment } as never) : undefined,
    undefined,
    telemetry
  );
  const pay = () =>
    useCase.executePaymentApproval(
      {
        merchant_id: scope.merchantId,
        session_id: scope.sessionId,
        external_order_id,
        order_total: total / 100,
        currency: "BRL",
      },
      id
    );
  try {
    await pay();
    await pay();
    if (failTelemetry) {
      assert.ok(fail.mock.callCount() > 0);
      assert.equal(confirmedPayment.mock.callCount(), 2);
      assert.equal(await db.completedOrder.count({ where: scope }), 1);
    }
    const rows = await db.checkoutEvent.findMany({ where: scope });
    return (eventName: string) =>
      rows.filter((r) => r.eventName === eventName).map((r) => r.metadata as Record<string, unknown>);
  } finally {
    await db.outboxMessage.deleteMany({ where: { merchantId: scope.merchantId } });
  }
}
test("T36-C52-approved replay records one order, responses and last stage", async (t) => {
  const events = await purchase(t);
  assert.equal(events("conversion_paid").length, 1);
  assert.equal(events("conversion_paid")[0].paidCents, 1350);
  assert.equal(events("conversion_paid")[0].stage, "completed");
  assert.equal(events("conversion_accepted")[0].variantId, "v2");
  assert.equal(events("conversion_declined")[0].offerId, "b".repeat(64));
});
test("T36-C56-attribute paid line net of proportional discount only", async (t) => {
  const events = await purchase(t);
  assert.deepEqual(
    events("conversion_attributed").map((r) => [r.offerId, r.variantId, r.quantity, r.paidCents]),
    [["a".repeat(64), "v2", 1, 450]]
  );
});
test("T36-C56-removed complement receives no attribution", async (t) => {
  const events = await purchase(t, true);
  assert.deepEqual(events("conversion_attributed"), []);
});

test("T36-C77-write failure after approval keeps payment and cashback confirmation", async (t) => {
  const events = await purchase(t, false, true);
  assert.deepEqual(events("conversion_paid"), []);
  assert.deepEqual(events("conversion_attributed"), []);
});
