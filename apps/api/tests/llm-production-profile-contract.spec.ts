import assert from 'node:assert/strict';
import test from 'node:test';
import {productionProfileBudget,productionProfileEndpoint,productionProfileLimits} from './llm-production-profile.js';

const request=(changes:Record<string,unknown>={})=>({method:'POST',headers:{Authorization:'Bearer isolated-test-credential'},body:JSON.stringify({model:'deepseek-flash',thinking:{type:'disabled'},max_tokens:10,messages:[],...changes})});
const response=()=>Response.json({model:'deepseek-flash',id:'synthetic',choices:[{finish_reason:'stop',message:{content:'{}'}}],usage:{prompt_tokens:10,completion_tokens:10,total_tokens:20}});
test('PQL-02 actual production URI and non-thinking Flash are bounded without widening the historical test guard',async()=>{
 let calls=0;const budget=productionProfileBudget(async(url,init)=>{calls++;assert.equal(String(url),productionProfileEndpoint);assert.equal(JSON.parse(String(init?.body)).thinking.type,'disabled');return response();});
 for(const url of ['https://api.deepseek.com/chat/completions','https://api.deepseek.com/v1/chat/completions?x=1','https://other.invalid/v1/chat/completions'])await assert.rejects(budget.fetch(url,request()));
 for(const changes of [{model:'deepseek-chat'},{thinking:{type:'enabled'}},{thinking:null}])await assert.rejects(budget.fetch(productionProfileEndpoint,request(changes)));
 assert.equal(calls,0);
 for(let n=0;n<22;n++)await budget.fetch(productionProfileEndpoint,request());
 assert.equal(calls,22);assert.equal(budget.report().calls,22);assert.ok(budget.report().receipts.every(row=>row.returnedModel==='deepseek-flash'&&row.thinkingMode==='disabled'));
 await assert.rejects(budget.fetch(productionProfileEndpoint,request()),{message:'provider_test_budget_exhausted'});assert.equal(calls,22);
});
test('PQL-02 a measured parent must leave room for all22 calls and the total USD0.50 ceiling',()=>{
 const parent={additionalCalls:170,estimatedAdditionalMicrosUSD:152142,priorMicrosUSD:50744,latest:{passed:true,budgetHealthy:true}};
 assert.deepEqual(productionProfileLimits(parent),{maxCalls:22,maxBudgetMicrosUSD:100000,priorNewCalls:170,priorNewMicrosUSD:152142,priorDiagnosticMicrosUSD:50744});
 assert.throws(()=>productionProfileLimits({...parent,additionalCalls:171}));
 assert.throws(()=>productionProfileLimits({...parent,estimatedAdditionalMicrosUSD:349257}));
 assert.throws(()=>productionProfileLimits({...parent,latest:{passed:true,budgetHealthy:false}}));
});
test('PQL-02 unknown usage and unexpected actual models stop the profile before another dispatch',async()=>{
 for(const payload of [{model:'deepseek-flash',choices:[]},{model:'deepseek-v4-pro',choices:[],usage:{prompt_tokens:1,completion_tokens:1,total_tokens:2}}]){
  let calls=0;const budget=productionProfileBudget(async()=>{calls++;return Response.json(payload);});
  await assert.rejects(budget.fetch(productionProfileEndpoint,request()));await assert.rejects(budget.fetch(productionProfileEndpoint,request()));assert.equal(calls,1);
 }
});
