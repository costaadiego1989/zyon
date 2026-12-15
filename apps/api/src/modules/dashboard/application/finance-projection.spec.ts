import test from "node:test";
import assert from "node:assert/strict";
import { projectSales, projectionWindow } from "./finance-projection.js";
const date = "2028-02-11";
const days = Array.from({ length: 30 }, (_, i) => ({
  date: new Date(Date.parse(date) - (30 - i) * 86400000)
    .toISOString()
    .slice(0, 10),
  grossCents: 1001,
}));
test("FIN-06 month end and next 30 days exclude partial day", () => {
  const result = projectSales(date, "2027-01-01", [
    ...days,
    { date, grossCents: 100000 },
  ]);
  assert.equal(result.month?.realized_brl, 100.1);
  assert.equal(result.month?.estimated_brl, 190.19);
  assert.equal(result.month?.closing_brl, 290.29);
  assert.equal(result.next30?.estimated_brl, 300.3);
  assert.equal(result.next30?.from, projectionWindow(date).from);
});
test("FIN-07 partial history and first day of month do not produce false zero", () => {
  assert.equal(projectSales(date, "2028-02-01", days).next30, null);
  assert.equal(projectSales(date, "2027-01-01", days.slice(0, 29)).month, null);
  assert.equal(projectSales("2028-03-01", "2027-01-01", days).month, null);
  assert.equal(projectSales(date, null, days).next30, null);
});
