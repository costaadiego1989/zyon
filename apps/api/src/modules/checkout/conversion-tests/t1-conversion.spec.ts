import test from 'node:test';
import assert from 'node:assert/strict';
import { conversionChannels, conversionFeatures, conversionStrategies, type CheckoutSettingsPatch } from "@zyon/shared-types";

test("T1-contract keeps legacy stores and enumerates opt-in settings", () => {
  const legacy: CheckoutSettingsPatch = { mode: "manual_only" };
  assert.equal(legacy.conversion, undefined);
  assert.deepEqual(conversionChannels, ["storefront", "whatsapp"]);
  assert.deepEqual(conversionStrategies, ["savings", "balanced", "ticket"]);
  assert.deepEqual(conversionFeatures, ["coupon", "countdown", "shipping", "reviews", "complement", "payment", "cashback", "savings"]);
});
