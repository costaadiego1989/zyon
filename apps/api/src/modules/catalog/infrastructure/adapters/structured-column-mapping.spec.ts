import assert from 'node:assert/strict';
import {test} from 'node:test';
import {LlmColumnMapper} from './llm-column-mapper.adapter.js';
import {CompositeColumnMapper} from './composite-column-mapper.adapter.js';
import {DeterministicColumnMapper} from './deterministic-column-mapper.adapter.js';
const identity={merchantId:'store-a',jobId:'job-a'},headers=['Title','Amount'];
const proposed={Title:'name',Amount:'price',_unitHints:{priceInReais:false}};
const wire=(content:string,patch:Record<string,unknown>={})=>({content,finishReason:'stop',usageKnown:true,usage:{promptTokens:10,completionTokens:10,totalTokens:20},...patch});
function fixture(options:{reply?:string;reject?:boolean;wire?:Record<string,unknown>;duringReview?:()=>void}={}){
 const calls:any[]=[];const chat={complete:async()=>{throw new Error('raw text transport forbidden');},completeStructured:async(request:any)=>{
  calls.push(request);if(calls.length===1)return wire(options.reply??JSON.stringify(proposed),options.wire);
  const input=JSON.parse(request.messages[1].content);assert.equal(input.merchantId,identity.merchantId);assert.equal(input.sessionId,identity.jobId);assert.equal(input.facts[0].value.headers[0],'Title');assert.deepEqual(JSON.parse(input.candidate),proposed);options.duringReview?.();
  return wire(JSON.stringify({schemaVersion:1,reviewId:input.reviewId,verdict:options.reject?'REJECT':'ALLOW',confidence:1,reason:options.reject?'UNSUPPORTED_CLAIM':'SUPPORTED',claims:[]}));
 }};return{mapper:new LlmColumnMapper(chat),calls};
}
test('CLS-07 current structured mapping and unit hints require independent contextual admission',async()=>{
 const f=fixture();assert.deepEqual(await f.mapper.tryMap(headers,[],identity),{mapping:{Title:'name',Amount:'price'},unitHints:{priceInReais:false}});assert.equal(f.calls.length,2);assert.equal(f.calls[0].responseFormat.type,'json_object');assert.equal(f.calls[1].purpose,'semantic_review');
});
test('CLS-07 whole JSON rejects fences suffixes invalid fields unknown headers and duplicate targets',async()=>{
 for(const reply of ['```json\n'+JSON.stringify(proposed)+'\n```',JSON.stringify(proposed)+' trailing',JSON.stringify({...proposed,Unknown:'stock'}),JSON.stringify({...proposed,Amount:'invented'}),JSON.stringify({...proposed,Amount:'name'}),JSON.stringify({...proposed,_unitHints:{priceInReais:'yes'}})]){const f=fixture({reply});assert.equal(await f.mapper.tryMap(headers,[],identity),null,reply);assert.equal(f.calls.length,1);}
});
test('CLS-07 missing identity raw-only transport incomplete or unknown usage cannot infer import fields',async()=>{
 const f=fixture();assert.equal(await f.mapper.tryMap(headers,[]),null);assert.equal(f.calls.length,0);
 for(const patch of [{usageKnown:false},{finishReason:'length'},{refusal:'no'},{toolCalls:[{}]}]){const g=fixture({wire:patch});assert.equal(await g.mapper.tryMap(headers,[],identity),null);assert.equal(g.calls.length,1);}
});
test('CLS-07 rejected or stale contextual mapping retains exact native fallback without candidate units',async()=>{
 const f=fixture({reject:true});const composite=new CompositeColumnMapper(f.mapper,new DeterministicColumnMapper());
 const result=await composite.mapColumns(headers,[],identity);assert.deepEqual(result,await new DeterministicColumnMapper().mapColumns(headers,[]));assert.equal(result.unitHints?.priceInReais,true);assert.equal(f.calls.length,2);
 const current={...identity};const stale=fixture({duringReview:()=>{current.merchantId='store-b';}});assert.equal(await stale.mapper.tryMap(headers,[],current),null);assert.equal(stale.calls.length,2);
});
