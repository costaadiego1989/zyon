import test from "node:test";
import assert from "node:assert/strict";
import { BILLING_PLANS } from "./billing-plans.js";

function scenario(seconds: number, budget: number, admissions: number) {
  const cost = (seconds * (0.5 * 10 * 32 + 0.5 * 20 * 64)) / 1e6;
  const provision = cost * 1.2;
  return {
    cost,
    provision,
    capacity: Math.max(0, Math.floor(budget / provision)),
    residual: Number((budget - provision * admissions).toFixed(4)),
  };
}
test("PLN-01 default voice limits derive from the guard budget", () => {
  assert.deepEqual(
    ["starter", "starter179", "growth", "scale"].map(
      (k) =>
        BILLING_PLANS[k as keyof typeof BILLING_PLANS].limits
          .voiceSessionsPerMonth
    ),
    [0, 0, 17, 34]
  );
  assert.equal(scenario(300, 10, 34).cost, 0.24);
  assert.equal(scenario(300, 5, 17).capacity, 17);
  assert.equal(scenario(300, 10, 34).capacity, 34);
});
type Measure = {
  period: string;
  currency: string;
  unit: string;
  amount: number;
};
function reconcile(
  ledger: Measure,
  invoice: Measure | undefined,
  sessions: number,
  interactions: number
) {
  if (
    !invoice ||
    invoice.period !== ledger.period ||
    invoice.currency !== ledger.currency ||
    invoice.unit !== ledger.unit ||
    !sessions ||
    !interactions
  )
    return null;
  return {
    difference: invoice.amount - ledger.amount,
    perSession: invoice.amount / sessions,
    perInteraction: invoice.amount / interactions,
  };
}
test("PLN-02 synthetic invoice comparison requires matching period currency and units", () => {
  const usage = {
    period: "2026-11",
    currency: "USD",
    unit: "audio",
    amount: 4,
  };
  assert.deepEqual(reconcile(usage, { ...usage, amount: 5 }, 10, 40), {
    difference: 1,
    perSession: 0.5,
    perInteraction: 0.125,
  });
  for (const patch of [
    { currency: "BRL" },
    { period: "2026-12" },
    { unit: "text" },
  ])
    assert.equal(reconcile(usage, { ...usage, ...patch }, 10, 40), null);
  assert.equal(reconcile(usage, undefined, 10, 40), null);
});
test("PLN-03 modeled short base and long sessions at full allowance", () => {
  assert.deepEqual(
    [120, 300, 600].map((n) => scenario(n, 5, 17).residual),
    [3.0416, 0.104, -4.792]
  );
  assert.deepEqual(
    [120, 300, 600].map((n) => scenario(n, 10, 34).residual),
    [6.0832, 0.208, -9.584]
  );
  assert.equal(scenario(600, 10, 34).capacity, 17);
});
test("PLN-04 no minimum entitlement follows from an insufficient budget", () => {
  assert.equal(scenario(300, 0.01, 1).capacity, 0);
});
