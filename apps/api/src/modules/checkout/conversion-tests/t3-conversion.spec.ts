import test from 'node:test';
import assert from 'node:assert/strict';
import { CheckoutSettingsEntity, getConversionPolicy } from "../../checkout-settings/domain/entities/checkout-settings.entity.js";

test("T3-C5-legacy settings do not enable either channel", () => {
  const entity = CheckoutSettingsEntity.createDefault({merchantId: "shop"});
  const original = entity.snapshot();
  const policy = getConversionPolicy(original, "storefront");
  assert.equal(original.conversion, undefined);
  assert.equal(policy.intelligent, false);
  assert.deepEqual(Object.values(policy.features), Array(8).fill(false));
  assert.equal(policy.strategy, "savings");
  policy.features.coupon = true;
  const next = entity.update({conversion:{storefront:policy}});
  policy.features.coupon = false;
  assert.equal(next.snapshot().conversion?.storefront?.features.coupon, true);
  assert.equal(next.snapshot().conversion?.whatsapp, undefined);
  assert.throws(() => entity.update({conversion:{storefront:{...policy,strategy:"fake" as never}}}), /conversion_invalid/);
  assert.throws(() => entity.update({conversion:{storefront:{...policy,features:{...policy.features, coupon: 1 as never}}}}), /conversion_invalid/);
});
