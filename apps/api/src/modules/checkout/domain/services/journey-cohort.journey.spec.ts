import assert from "node:assert/strict";
import test from "node:test";
import { resolveFunnelRange } from "../../../../shared/analytics/funnel-range.js";
import { journeyCohort } from "./journey-cohort.js";

const range = resolveFunnelRange("today", { from: "2026-12-20", to: "2026-12-20" });
const entry = new Date("2026-12-20T13:00:00Z");
const deadline = new Date("2026-12-27T13:00:00Z");
const journey = (id: string, enteredAt = entry, ...payments: Date[]) => ({
  id, enteredAt, purchases: payments.map((paidAt, index) => ({ orderId: id + "-" + index, paidAt })),
});

test("Zyon_FUN_11", () => {
  const buyer = journey("one", entry, entry, deadline);
  buyer.purchases.push(buyer.purchases[1]);
  const cohort = journeyCohort([buyer, journey("two")], range, deadline);
  assert.equal(cohort.convertedJourneys, 1);
  assert.equal(cohort.paidOrders, 2);
  assert.equal(cohort.conversionPercent, 50);
});

test("Zyon_FUN_14", () => {
  const one = journey("first", range.from, entry);
  const rows = [
    one, one, journey("last", range.to),
    journey("yesterday", new Date("2026-12-20T02:59:59.999Z"), entry),
    journey("tomorrow", new Date("2026-12-21T03:00:00Z"), deadline),
  ];
  const cohort = journeyCohort(rows, range, deadline);
  assert.equal(cohort.totalJourneys, 2);
  assert.equal(cohort.paidOrders, 1);
  assert.equal(cohort.partial, true);
});

test("Zyon_FUN_15", () => {
  const cohort = journeyCohort([journey("first", entry, entry), journey("last", entry, deadline)], range, deadline);
  assert.equal(cohort.convertedJourneys, 2);
  assert.equal(cohort.conversionPercent, 100);
  assert.equal(cohort.partial, false);
  assert.equal(cohort.windowHours, 168);
});

test("Zyon_FUN_16", () => {
  const late = new Date(deadline.getTime() + 1);
  const early = new Date(entry.getTime() - 1);
  const cohort = journeyCohort([journey("late", entry, early, late)], range, late);
  assert.equal(cohort.paidOrders, 0);
  assert.equal(cohort.conversionPercent, 0);
  assert.equal(cohort.partial, false);
});

test("open window excludes future sales and entries, empty population has no rate", () => {
  const cohort = journeyCohort([journey("now", entry, deadline), journey("later", range.to)], range, entry);
  assert.equal(cohort.totalJourneys, 1);
  assert.equal(cohort.partial, true);
  assert.equal(cohort.paidOrders, 0);
  const empty = journeyCohort([], range, entry);
  assert.equal(empty.conversionPercent, null);
  assert.equal(empty.partial, false);
});

test("invalid dates, reversed periods and missing identities fail closed", () => {
  assert.throws(() => journeyCohort([], { from: range.to, to: range.from }, entry), /journey_range/);
  assert.throws(() => journeyCohort([journey("", entry)], range, entry), /journey_id/);
  assert.throws(() => journeyCohort([journey("bad", new Date(NaN))], range, entry), /journey_date/);
  assert.throws(() => journeyCohort([journey("bad", entry, new Date(NaN))], range, entry), /journey_date/);
});
