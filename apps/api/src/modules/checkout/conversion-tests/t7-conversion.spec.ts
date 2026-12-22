import test from 'node:test';
import assert from 'node:assert/strict';
import { rankOffers, type ConversionCandidate } from "../domain/services/conversion-ranking.js";
const coupon:ConversionCandidate = {
  action:{kind:"coupon", code:"OFF", offerId:"a", revision:"1", benefit:"R$ 10"},
  available:true, marginAllowed:true, eligible:true, declined:false, discountCents:1000,
  shippingDiscountCents:0, totalCents:5000, marginCents:1000, relevance:3,
};
const second = {...coupon,action:{...coupon.action,offerId:"b"}, discountCents:0,shippingDiscountCents:1500,totalCents:9000,marginCents:500,relevance:1};
test("T7-C18-one offer survives a deterministic tie",()=>{
  assert.deepEqual(rankOffers([{...second,action:coupon.action},second],"savings"),coupon.action);
});
test("T7-C26-blocked alternatives never win",()=>{
  for(const patch of [{available:false},{marginAllowed:false},{eligible:false},{declined:true}]){
    assert.deepEqual(rankOffers([coupon,{...second,...patch}],"ticket"),coupon.action);
  }
});
test("T7-C31-channel strategy changes the decision",()=>{
  assert.deepEqual(rankOffers([coupon,second],"balanced"),coupon.action);
  assert.deepEqual(rankOffers([coupon,second],"ticket"),second.action);
});
test("T7-C32-add only immediate incremental reductions",()=>{
  assert.deepEqual(rankOffers([coupon,{...second,discountCents:700,shippingDiscountCents:400}],"savings"),second.action);
});
test("T7-C33-15 of shipping beats 10 plus 20 future credit",()=>{
  const deferred = {...coupon, cashbackCents:2000};
  assert.deepEqual(rankOffers([deferred,second],"savings"),second.action);
});
