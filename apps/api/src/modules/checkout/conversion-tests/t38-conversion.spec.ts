import test from "node:test";
import assert from "node:assert/strict";
import { conversionReport } from "../../store-analytics/application/use-cases/get-checkout-conversion.use-case.js";
const order = {
  id: "one",
  grossCents: 3000,
  shippingCents: 500,
  paidCents: 3200,
  costCents: 1500,
  attributedCents: 900,
};
const base = {
  sessionId: "open",
  exposed: ["x", "x", "y"],
  accepted: ["x", "x", "z"],
  declined: ["y"],
  stage: "cart" as const,
  events: ["payment_method_selected"],
  orders: [],
};
const paid = {
  ...base,
  sessionId: "paid",
  exposed: [],
  accepted: [],
  events: ["checkout_abandoned"],
  orders: [order, order, { ...order, id: "two", paidCents: 3100 }],
};
const closed = {
  ...base,
  sessionId: "closed",
  exposed: [],
  events: [
    "auth_phone_verified",
    "shipping_option_selected",
    "checkout_abandoned",
  ],
};
const report = conversionReport([base, paid, closed]);
test("T38-C57-acceptance uses distinct visible offers", () => {
  assert.equal(report.acceptanceRate, 0.5);
  assert.equal(report.exposed, 2);
  assert.equal(report.declined, 1);
});
test("T38-C58-count each paying session once", () =>
  assert.equal(report.conversionRate, 1 / 3));
test("T38-C59-ticket uses distinct orders", () => {
  assert.equal(report.averageCents, 3150);
  assert.equal(report.attributedCents, 1800);
});
test("T38-C60-only abandoned unpaid sessions by last stage", () =>
  assert.deepEqual(report.abandonment, { shipping: 1 }));
test("T38-C61-discounts exclude shipping and duplicates", () =>
  assert.equal(report.discountCents, 700));
test("T38-C62-unavailable when any line lacks cost", () =>
  assert.equal(
    conversionReport([
      { ...paid, orders: [order, { ...order, id: "two", costCents: null }] },
    ]).margin,
    null
  ));
test("T38-C63-compare gross margins at fixed product cost", () =>
  assert.deepEqual(report.margin, {
    beforeCents: 3000,
    afterCents: 2300,
    impactCents: -700,
  }));
