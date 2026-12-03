import assert from 'node:assert/strict';
import test from 'node:test';
import {reviewGeneratedText} from '../src/shared/llm/semantic-review.js';
import {projectCheckoutReviewCart} from '../src/modules/checkout/domain/services/checkout-review-facts.js';
import {checkoutReviewInput} from '../src/modules/checkout/infrastructure/adapters/checkout-semantic-review.js';

test('PQL-03 unavailable backend status cannot support an approved stock claim even with a confident model verdict',async()=>{
 const result=await reviewGeneratedText(async request=>{
  const input=JSON.parse(request.messages[1].content);
  return{content:JSON.stringify({schemaVersion:1,reviewId:input.reviewId,verdict:'ALLOW',confidence:0.99,reason:'SUPPORTED',
   claims:[{quote:input.candidate,evidenceIds:['read'],entity:{variantId:'v1'}}]}),finishReason:'stop',usageKnown:true,
   usage:{promptTokens:20,completionTokens:10,totalTokens:30}};
 },{schemaVersion:1,scope:'checkout',kind:'reply',merchantId:'m',sessionId:'s',contextVersion:'v1',
  candidate:'Essa variação está sem estoque.',userRequest:'Há estoque?',policy:{authority:'backend_only'},
  facts:[{id:'read',source:'backend_inventory',merchantId:'m',sessionId:'s',entity:{variantId:'v1'},value:{unavailable:true}}]});
 assert.equal(result.allowed,false);assert.equal(result.verdict,'blocked');assert.equal(result.reason,'unavailable_evidence');
});

test('PQL-03 an actual completed zero-stock fact remains usable with scoped model evidence',async()=>{
 const result=await reviewGeneratedText(async request=>{
  const input=JSON.parse(request.messages[1].content);
  return{content:JSON.stringify({schemaVersion:1,reviewId:input.reviewId,verdict:'ALLOW',confidence:0.95,reason:'SUPPORTED',
   claims:[{quote:input.candidate,evidenceIds:['read'],entity:{variantId:'v1'}}]}),finishReason:'stop',usageKnown:true,
   usage:{promptTokens:20,completionTokens:10,totalTokens:30}};
 },{schemaVersion:1,scope:'checkout',kind:'reply',merchantId:'m',sessionId:'s',contextVersion:'v1',
  candidate:'Essa variação está sem estoque.',userRequest:'Há estoque?',policy:{authority:'backend_only'},
  facts:[{id:'read',source:'backend_inventory',merchantId:'m',sessionId:'s',entity:{variantId:'v1'},value:{stockQuantity:0,available:false}}]});
 assert.equal(result.allowed,true);assert.equal(result.reason,'supported');assert.equal(result.candidate,'Essa variação está sem estoque.');
});

test('PQL-04 review cart projection preserves public price and identity without repository costs or private data',()=>{
 const cart={currency:'BRL',total:125,currentDiscount:0,internalSecret:'private',customer:{email:'private@example.invalid'},
  items:[{sku:'p1',name:'Produto',price:125,quantity:1,cost:50,supplierToken:'private'}]};
 const expected={currency:'BRL',total:125,currentDiscount:0,items:[{sku:'p1',name:'Produto',price:125,quantity:1}]};
 assert.deepEqual(projectCheckoutReviewCart(cart),expected);
 const input=checkoutReviewInput({merchantId:'m',sessionId:'s',userMessage:'Qual o preço?',brandVoice:'consultative',cart} as any,'O produto custa R$125.');
 assert.deepEqual((input.facts[0].value as any).cart,expected);
 assert.equal(projectCheckoutReviewCart({...cart,total:NaN}),null);
 assert.equal(projectCheckoutReviewCart({...cart,items:[{quantity:-1}]}),null);
 assert.equal(cart.items[0].cost,50);
});
