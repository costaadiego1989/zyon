import test from 'node:test';
import assert from 'node:assert/strict';
import { CheckoutConversionService } from "../application/services/checkout-conversion.service.js";
import { ConversionSnapshotService, type ConversionInput } from "../application/services/conversion-snapshot.service.js";
import { getConversionPolicy } from "../../checkout-settings/domain/entities/checkout-settings.entity.js";
const input:ConversionInput={merchantId:"shop",sessionId:"s",revision:"v1",channel:"storefront",cart:{items:[],currency:"BRL",total:100}};
const expiresAt="2030-01-01T00:00:00.000Z";
function fixture(fail=false){
  const policy=getConversionPolicy({},"storefront");
  policy.intelligent=true;
  policy.features.coupon=true;
  policy.features.complement=true;
  policy.features.countdown=true;
  const service=new CheckoutConversionService({async get(){return {conversion:{storefront:policy}}}},
    new ConversionSnapshotService({async quote(){
      return {benefits:{discountCents:500},payment:[],reviews:[],candidates:[{
        action:{kind:"coupon",offerId:"a",revision:"v1",expiresAt,code:"10",benefit:"R$ 10"},
        eligible:true,available:true,marginAllowed:true,declined:false,discountCents:1000,shippingDiscountCents:0,
        totalCents:9000,marginCents:1000,relevance:1,
      }]};
    }},{async suggest(){if(fail) throw Error("unavailable");return []}}));
  return {service,policy};
}
test("T10-C7-deactivated or unavailable actions never reach a buyer",async()=>{
  const {service,policy}=fixture();
  assert.equal(await service.evaluate({...input,channel:"whatsapp"}),undefined);
  assert.equal((await service.evaluate({...input,chargeActive:true}))?.action,undefined);
  assert.equal((await service.evaluate({...input,revision:"v2"}))?.action,undefined);
  policy.features.coupon=false;
  assert.deepEqual(await service.evaluate(input),{strategy:"savings"});
});
test("T10-C22-recommendation failure returns no override and preserves cart",async()=>{
  const before=structuredClone(input);
  assert.equal(await fixture(true).service.evaluate(input),undefined);
  assert.deepEqual(input,before);
});
test("T10-C35-reopening never restarts a timer",async t=>{
  t.mock.timers.enable({apis:["Date"],now:Date.parse(expiresAt)-2000});
  const {service}=fixture();
  for(let i=0;i<2;i++){
    const view=await service.evaluate(input);
    assert.equal(view?.action?.expiresAt,expiresAt);
    assert.equal(view?.countdown,true);
    t.mock.timers.tick(1000);
  }
  assert.equal((await service.evaluate(input))?.action,undefined);
});
