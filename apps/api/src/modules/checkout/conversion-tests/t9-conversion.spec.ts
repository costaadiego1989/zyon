import test from 'node:test';
import assert from 'node:assert/strict';
import { conversionReview } from "../application/services/conversion-review.js";
const verified = {merchantId:"shop",productId:"p",approved:true,verified:true,moderationStatus:"approved",orderId:"o",text:" Ótimo ",body:null};
test("T9-C37-unverified, private and unrelated reviews are hidden",()=>{
  for(const override of [{approved:false},{verified:false},{moderationStatus:"rejected"},{orderId:null},{merchantId:"another"},{productId:"q"},{text:" "}]){
    assert.equal(conversionReview("shop",["p"],[{...verified,...override}]),undefined);
  }
});
test("T9-C42-only product identity and public text leave the service",()=>{
  assert.deepEqual(conversionReview("shop",["p"],[verified]),{productId:"p",text:"Ótimo"});
});
