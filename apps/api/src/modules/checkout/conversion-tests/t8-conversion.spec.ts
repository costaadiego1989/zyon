import test from 'node:test';
import assert from 'node:assert/strict';
import { ConversionSnapshotService, type ConversionInput } from "../application/services/conversion-snapshot.service.js";
const input: ConversionInput = {merchantId:"store",sessionId:"s",channel:"whatsapp",revision:"r",
  cart:{currency:"BRL",total:10,items:[{sku:"a",product_id:"p",name:"Item",price:10,quantity:1}]}};
function fixture(){
  const batches:string[][]=[];
  const service=new ConversionSnapshotService({
    async quote({ merchantId },ids){
      assert.equal(merchantId,"store");
      batches.push(ids);
      return {benefits:{discountCents:200}, candidates:[], reviews:[], payment:[
        {method:"pix",label:"Pix"},{method:"credit_card",label:"3x sem juros"},{method:"boleto",label:"Boleto"}
      ]};
    }
  },{async suggest(){return [{sku:"b",product_id:"q",name:"Extra",unit_price:2}]}});
  return {service,batches};
}
test("T8-C12-switching method removes stale terms",async()=>{
  const {service}=fixture();
  assert.deepEqual((await service.read({...input,paymentMethod:"credit_card"},false)).payment,["3x sem juros"]);
  assert.deepEqual((await service.read({...input,paymentMethod:"pix"},false)).payment,["Pix"]);
});
test("T8-C17-batch lookup scopes products and supports only current Pix and card terms",async()=>{
  const {service,batches}=fixture();
  const view=await service.read(input,true);
  assert.deepEqual(view.payment,["Pix","3x sem juros"]);
  assert.equal(view.savingsCents,200);
  assert.deepEqual(batches,[["p","q"]]);
});
