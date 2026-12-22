import test from 'node:test';
import assert from 'node:assert/strict';
import { projectBenefits } from "../domain/services/conversion-benefits.js";
const shipping = { minimumCents: 19900, eligibleCents: 17900, destinationEligible: true, applied:false };
const cashback = { minimumCents: 10000, eligibleCents: 10000, projectedCents: 500 };
test("T6-C8-show remaining shipping spend", () => {
  assert.deepEqual(projectBenefits({shipping}).shipping,{minimumCents:19900,eligibleCents:17900,gapCents:2000,state:"pending"});
});
test("T6-C9-never promise shipping without a validated destination", () => {
  assert.equal(projectBenefits({shipping:{...shipping,destinationEligible:false,applied:true}}).shipping,undefined);
});
test("T6-C10-earn threshold uses eligible net value", () => {
  assert.equal(projectBenefits({cashback}).cashback?.projectedCents,500);
  assert.equal(projectBenefits({cashback:{...cashback,eligibleCents:9999}}).cashback?.projectedCents,0);
});
test("T6-C11-future credit is excluded from current savings", () => {
  assert.equal(projectBenefits({discountCents:1000,cashback}).savingsCents,1000);
});
test("T6-C13-credit is separate from discounts and confirmed shipping reduction", () => {
  const result=projectBenefits({discountCents:600, shippingDiscountCents:400,cashback});
  assert.equal(result.savingsCents,1000);
  assert.equal(result.cashback?.projectedCents,500);
});
