import test from "node:test";
import assert from "node:assert/strict";
import { shoppingSearchEvidence } from "./shopping-search-evidence.js";

test("residual canonical search preserves verified ingredient and preventive criteria", () => {
  const plan = { version: 1, attributes: [{ name: "composição", value: "70% cacau", priority: "required", operator: "equals" }],
    unsupportedCriteria: [], minPriceCents: 1000, maxPriceCents: 2000 } as any;
  const result = shoppingSearchEvidence(plan, 2);
  assert.equal(result.status, "verified"); assert.deepEqual(result.appliedPlan, plan);
  assert.ok(result.message.includes("composição: 70% cacau"));
  assert.ok(result.message.includes("10,00")); assert.ok(result.message.includes("20,00"));
  const unsupported = shoppingSearchEvidence({ ...plan, unsupportedCriteria: ["frete grátis sem cotação"] }, 0);
  assert.equal(unsupported.status, "unsupported");
  assert.ok(unsupported.message.includes("frete grátis sem cotação"));
});
