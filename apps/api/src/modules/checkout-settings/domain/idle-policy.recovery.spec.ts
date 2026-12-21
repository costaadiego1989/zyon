import assert from "node:assert/strict";
import test from "node:test";
import { CheckoutSettingsEntity } from "./entities/checkout-settings.entity.js";
import { idlePolicyFor, validateIdlePolicy } from "./idle-policy.js";

test("unconfigured channels keep legacy behaviour even when the other channel opts in", () => {
  const policy = CheckoutSettingsEntity.createDefault({ merchantId: "store" }).snapshot().interventionPolicy;
  assert.deepEqual(idlePolicyFor(policy, "storefront"), { mode: "legacy", revision: 0 });
  const whatsapp = { mode: "ai", tone: "inherit", revision: 1 } as const;
  policy.idlePolicies = { whatsapp };
  assert.deepEqual(idlePolicyFor(policy, "whatsapp"), whatsapp);
  assert.deepEqual(idlePolicyFor(policy, "storefront"), { mode: "legacy", revision: 0 });
});

test("fixed messages are trimmed before counting 1 to 300 Unicode characters", () => {
  for (const text of ["x", "👋".repeat(300)]) {
    assert.deepEqual(validateIdlePolicy({ mode: "fixed", text: "  " + text + "  " }), { mode: "fixed", text });
  }
  for (const text of [null, undefined, 1, "", "  \n", "a".repeat(301)]) {
    assert.throws(() => validateIdlePolicy({ mode: "fixed", text }), /idle_text_invalid/);
  }
});

test("AI requires a known style and a non-empty custom description only for custom", () => {
  assert.deepEqual(validateIdlePolicy({ mode: "ai", tone: "custom", customTone: "  natural " }),
    { mode: "ai", tone: "custom", customTone: "natural" });
  for (const policy of [
    { mode: "legacy" }, { mode: "ai", tone: "unknown" }, { mode: "ai", tone: "custom", customTone: " " },
    { mode: "ai", tone: "custom", customTone: "x".repeat(201) }, { mode: "ai", tone: "direct", customTone: "x" },
    { mode: "fixed", text: "olá", tone: "direct" }, { mode: "ai", text: "olá", tone: "inherit" },
  ]) assert.throws(() => validateIdlePolicy(policy), /idle_/);
});

test("the shared idle clock accepts only integers in the inclusive 10 to 3600 range", () => {
  const settings = CheckoutSettingsEntity.createDefault({ merchantId: "store" });
  for (const idleSeconds of [10, 180, 3600]) {
    assert.equal(settings.update({ interventionPolicy: { idleSeconds } }).snapshot().interventionPolicy.idleSeconds, idleSeconds);
  }
  for (const idleSeconds of [9, 179.5, 3601, NaN, Infinity, "180", null]) {
    assert.throws(() => settings.update({ interventionPolicy: { idleSeconds } } as never), /idle_seconds_out_of_range/);
    assert.equal(settings.snapshot().interventionPolicy.idleSeconds, 180);
  }
});
