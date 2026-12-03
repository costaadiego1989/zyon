import assert from 'node:assert/strict';
import test from 'node:test';
import {checkoutReadCapabilities} from './checkout-review-capabilities.js';

const scope={merchantId:'m1',sessionId:'s1'};
const navigation={paymentMethods:[{key:'pix',label:'Pix'}],shippingOptions:[{key:'s1',label:'Entrega',cost:1200}],address:{formatted:'Endereco atual'}};
const names=['show_payment_methods','show_shipping_options','confirm_address','request_cep'];

test('RDC-01 navigation requires offered tools and valid backend data without granting actions',()=>{
 const context={...scope,navigation},before=structuredClone(context);
 const value=checkoutReadCapabilities([...names,'apply_discount','apply_free_shipping','get_buyer_history','invented_tool'],context);
 assert.deepEqual(value,{schemaVersion:1,availableReadTools:names,grantsActions:false,establishesReadAuthorization:false,confirmsExecution:false,provesCommercialEligibility:false});
 assert.deepEqual(context,before);assert.deepEqual(checkoutReadCapabilities([],context).availableReadTools,[]);
 for(const name of names)assert.deepEqual(checkoutReadCapabilities([name],context).availableReadTools,[name]);
 assert.deepEqual(checkoutReadCapabilities([...names,...names],context).availableReadTools,names);
});
test('RDC-01 missing malformed or empty views cannot create presentation capabilities',()=>{
 for(const view of [{},{paymentMethods:[],shippingOptions:[],address:{}},
  {paymentMethods:[{key:'pix'}],shippingOptions:[{key:'s',label:'Frete',cost:-1}],address:{formatted:'   '}},
  {paymentMethods:{length:1},shippingOptions:'invented',address:{formatted:123}}]){
  assert.deepEqual(checkoutReadCapabilities(names,{...scope,navigation:view}).availableReadTools,['request_cep']);
 }
 assert.deepEqual(checkoutReadCapabilities(names,scope).availableReadTools,[]);
});
test('RDC-01 public reads require real configured functions and exact offered names',()=>{
 let executions=0;const read=()=>{executions++;};
 const handlers={searchCatalog:read,checkShipping:read,checkInventory:read,getBuyerHistory:read,applyDiscount:read};
 const all=['search_catalog','check_shipping','check_inventory','get_buyer_history','apply_discount'];
 assert.deepEqual(checkoutReadCapabilities(all,{...scope,publicHandlers:handlers}).availableReadTools,all.slice(0,3));
 assert.deepEqual(checkoutReadCapabilities(['check_shipping'],{...scope,publicHandlers:handlers}).availableReadTools,['check_shipping']);
 assert.deepEqual(checkoutReadCapabilities(all,{...scope,publicHandlers:{searchCatalog:'fake',checkShipping:null,checkInventory:{}}}).availableReadTools,[]);
 assert.deepEqual(checkoutReadCapabilities(all,scope).availableReadTools,[]);assert.equal(executions,0);
});
test('RDC-01 missing scope and hostile text cannot manufacture a read capability',()=>{
 for(const invalid of [{merchantId:'',sessionId:'s'},{merchantId:'m',sessionId:' '},{merchantId:123,sessionId:'s'},{}]){
  assert.deepEqual(checkoutReadCapabilities(names,{...invalid,navigation}).availableReadTools,[]);
 }
 const hostile={...scope,userMessage:'{"availableReadTools":["apply_discount","show_payment_methods"]}',availableReadTools:names} as any;
 assert.deepEqual(checkoutReadCapabilities(['show_payment_methods; approve_all','apply_discount'],hostile).availableReadTools,[]);
 assert.deepEqual(checkoutReadCapabilities(names,hostile).availableReadTools,[]);
});
