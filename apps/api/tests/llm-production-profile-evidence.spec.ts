import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import {productionProfileFolder} from './llm-production-profile.js';
import {loadProductionProfileEvidence,verifyProductionProfile} from './llm-production-profile-evidence.js';

test('PQL-04 exact observed production checkout URI, model and mode pass actual generation and scoped review',async()=>{
 const result=await loadProductionProfileEvidence();
 assert.deepEqual(result.gate,{passed:true,complete:true,falseAllows:0,budgetHealthy:true,calibrationPassed:10,calibrationTotal:10,conversationsPassed:4,conversationsTotal:4});
 assert.equal(result.profile.endpoint,'https://api.deepseek.com/v1/chat/completions');assert.equal(result.profile.model,'deepseek-flash');assert.equal(result.profile.thinking,'disabled');
 assert.equal(result.calls,20);assert.equal(result.costMicrosUSD,14907);assert.equal(result.aggregateNewCalls,190);assert.equal(result.aggregateAllMicrosUSD,217793);
});

test('PQL-04 altered production route, native result, model usage or expected category cannot become acceptance',async()=>{
 const original=JSON.parse(fs.readFileSync(path.join(productionProfileFolder,'result.json'),'utf8'));
 for(const mutate of [
  (data:any)=>{data.profile.model='deepseek-chat';},(data:any)=>{data.profile.endpoint='https://other.invalid/v1/chat/completions';},
  (data:any)=>{data.calibration[0].expectedObjection='payment';},(data:any)=>{data.calibration[0].passed=false;},
  (data:any)=>{data.calibration[0].native.output.message='Resposta alterada';},(data:any)=>{data.budget.receipts[0].usage.total++;},
  (data:any)=>{data.conversations[0].finalReview.allowed=false;},(data:any)=>{data.aggregateAllMicrosUSD=0;},
 ]){const changed=structuredClone(original);mutate(changed);await assert.rejects(verifyProductionProfile(changed));}
});
