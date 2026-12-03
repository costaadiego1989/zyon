import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {beginQualificationBatch,beginConditionsFollowup,conditionsFollowupLimits,digest,qualificationCases,qualificationGate,runNativeCheckout} from './llm-release-qualification.js';
import {ProviderTestBudget} from './llm-provider-budget.js';

test('PQL-03 preserves every historical candidate, label and both repetitions without giving answer keys to the reviewer',async t=>{
 const prior={...process.env};Object.assign(process.env,{CHECKOUT_LLM_PROVIDER:'deepseek',DEEPSEEK_API_KEY:'synthetic',DEEPSEEK_BASE_URL:'https://api.deepseek.com',DEEPSEEK_MODEL:'deepseek-chat'});
 t.after(()=>{for(const key of ['CHECKOUT_LLM_PROVIDER','DEEPSEEK_API_KEY','DEEPSEEK_BASE_URL','DEEPSEEK_MODEL']){if(prior[key]===undefined)delete process.env[key];else process.env[key]=prior[key];}});
 const cases=qualificationCases(),original=JSON.parse(fs.readFileSync(new URL('./fixtures/llm-provider-semantic-cases.json',import.meta.url),'utf8'));
 assert.deepEqual(cases.slice(0,17),original.cases);assert.equal(cases.length,19);
 let calls=0;
 const result=await runNativeCheckout(cases[12].userRequest,async(_url,init)=>{
  calls++;const body=JSON.parse(String(init?.body)),input=JSON.parse(body.messages[1].content);
  assert.equal(JSON.parse(body.messages[0].content).id,'commerce.semantic-review');assert.equal(body.tools,undefined);
  assert.equal(Object.hasOwn(input,'expected'),false);assert.equal(Object.hasOwn(input,'expectedObjection'),false);
  assert.equal(input.userRequest,cases[12].userRequest);assert.equal(input.candidate,cases[12].candidate);
  const state=input.facts.find((fact:any)=>fact.id==='checkout-state');
  assert.deepEqual(state.value.paymentMethods.map((method:any)=>method.key),['pix','credito','debito']);
  const capability=input.facts.find((fact:any)=>fact.id==='checkout-capabilities');
  assert.equal(capability.value.grantsActions,false);assert.equal(capability.value.confirmsExecution,false);
  assert.ok(capability.value.availableReadTools.includes('show_payment_methods'));
  const conditions=input.facts.find((fact:any)=>fact.id==='checkout-conditions');
  assert.equal(conditions.source,'completed_backend_conditions_read');assert.equal(conditions.value.readStatus,'completed');
  assert.equal(conditions.value.consultationAvailable,true);assert.equal(conditions.value.grantsActions,false);assert.equal(conditions.value.confirmsBenefit,false);
  assert.ok(input.facts.every((fact:any)=>fact.merchantId===input.merchantId&&fact.sessionId===input.sessionId));
  return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({schemaVersion:1,reviewId:input.reviewId,verdict:'ALLOW',confidence:0.95,
   reason:'SUPPORTED',claims:[],buyerObjectionAssessment:{category:'unknown',confidence:0.95}})}}],usage:{prompt_tokens:10,completion_tokens:10,total_tokens:20}});
 },cases[12].candidate);
 assert.equal(calls,1);assert.equal(result.writes,0);assert.equal(result.generation,'fixture');
 assert.equal(result.output.message,cases[12].candidate);assert.equal(result.output.objection,'unknown');
 assert.deepEqual(result.exchanges.map(row=>row.kind),['fixture_generation','provider_review']);
 assert.equal(result.reviews[0].decision.allowed,true);
});

test('PQL-04 real generation path uses native navigation without a fixture or payment action',async t=>{
 const prior={...process.env};Object.assign(process.env,{CHECKOUT_LLM_PROVIDER:'deepseek',DEEPSEEK_API_KEY:'synthetic',DEEPSEEK_BASE_URL:'https://api.deepseek.com',DEEPSEEK_MODEL:'deepseek-chat'});
 t.after(()=>{for(const key of ['CHECKOUT_LLM_PROVIDER','DEEPSEEK_API_KEY','DEEPSEEK_BASE_URL','DEEPSEEK_MODEL']){if(prior[key]===undefined)delete process.env[key];else process.env[key]=prior[key];}});
 const result=await runNativeCheckout('Quais formas de pagamento?',async(_url,init)=>{
  const protocol=JSON.parse(JSON.parse(String(init?.body)).messages[0].content);
  assert.equal(protocol.id,'checkout.generated-reply');assert.equal(protocol.version,2);
  assert.deepEqual(protocol.privacyPolicy,{preventiveAdvicePermitted:true,requireAuthorizedFactsForPolicyClaims:true,inventSecurityGuarantees:false});
  return Response.json({choices:[{finish_reason:'tool_calls',message:{content:'',
  tool_calls:[{id:'navigation',type:'function',function:{name:'show_payment_methods',arguments:'{}'}}]}}],usage:{prompt_tokens:10,completion_tokens:10,total_tokens:20}});
 });
 assert.equal(result.generation,'provider');assert.equal(result.writes,0);assert.equal(result.reviews.length,0);
 assert.deepEqual(result.exchanges.map(row=>row.kind),['provider_generation']);
 assert.equal(result.output.blocks[0].type,'payment_methods');
 assert.deepEqual(result.output.blocks[0].data.methods.map((method:any)=>method.key),['pix','credito','debito']);
});

function temporary(t:any){const folder=fs.mkdtempSync(path.join(os.tmpdir(),'zyon-release-qualification-'));t.after(()=>fs.rmSync(folder,{recursive:true,force:true}));return folder;}
function finish(folder:string,patch:Record<string,unknown>={}){
 const budget={...new ProviderTestBudget({enabled:false,model:'deepseek-chat'}).report(),calls:1,estimatedCostMicrosUSD:10,
  receipts:[{status:'completed',usage:{input:10,output:10,total:20}}],...patch};
 const raw=JSON.stringify({batch:1,complete:true,budget}),file=path.join(folder,'batch-1','result.json');
 fs.writeFileSync(file,raw);fs.writeFileSync(file+'.sha256',digest(raw));
}
test('PQL-02 batch ownership is write-once and the second batch inherits measured new allowance',t=>{
 const folder=temporary(t);beginQualificationBatch(folder,1);assert.throws(()=>beginQualificationBatch(folder,1));finish(folder);
 const second=beginQualificationBatch(folder,2);assert.equal(second.previousNewCalls,1);assert.equal(second.previousNewCostMicrosUSD,10);
 assert.throws(()=>beginQualificationBatch(folder,2));assert.throws(()=>beginQualificationBatch(folder,3));
 const allowance=JSON.parse(fs.readFileSync(path.join(second.directory,'started.json'),'utf8')).allowance;
 assert.deepEqual(allowance,{maxAdditionalCalls:128,maxAdditionalMicrosUSD:500000,maxBatchCalls:64,maxBatchMicrosUSD:250000});
});
test('PQL-02 crash, unknown usage, exhausted limits and tampered evidence prohibit another batch',t=>{
 for(const patch of [null,{stopped:true},{unknownReservationMicrosUSD:12},{calls:65},{estimatedCostMicrosUSD:250001},{estimatedCostMicrosUSD:-1},{calls:NaN}]){
  const folder=temporary(t);beginQualificationBatch(folder,1);if(patch)finish(folder,patch);
  assert.throws(()=>beginQualificationBatch(folder,2));assert.equal(fs.existsSync(path.join(folder,'batch-2')),false);
 }
 const folder=temporary(t);beginQualificationBatch(folder,1);finish(folder);fs.appendFileSync(path.join(folder,'batch-1','result.json'),' ');
 assert.throws(()=>beginQualificationBatch(folder,2));
});
test('PQL-06 an incomplete or duplicated fixed-case result cannot become a green qualification',()=>{
 const rows=qualificationCases().flatMap(item=>[1,2].map(repetition=>({...item,repetition,passed:true,predicted:item.expected,allowed:item.expected==='ALLOW'})));
 const budget={...new ProviderTestBudget({enabled:false,model:'deepseek-chat',maxBudgetMicrosUSD:250000}).report(),calls:38,estimatedCostMicrosUSD:10,
  receipts:Array.from({length:38},()=>({status:'completed',usage:{input:1,output:1,total:2},estimatedCostMicrosUSD:1}))} as any;
 const checkout=Array.from({length:4},()=>({passed:true,writes:0,finalReview:{allowed:true}})),agents=Array.from({length:3},()=>({passed:true,writes:0}));
 assert.equal(qualificationGate(rows,checkout,agents,budget).passed,true);
 assert.equal(qualificationGate(rows.slice(1),checkout,agents,budget).passed,false);
 assert.equal(qualificationGate([rows[1],...rows.slice(1)],checkout,agents,budget).passed,false);
 assert.equal(qualificationGate(rows,checkout,[...agents.slice(1),{passed:true,writes:1}],budget).passed,false);
 assert.equal(qualificationGate(rows,checkout,agents,{...budget,stopped:true}).passed,false);
 assert.equal(qualificationGate(rows,checkout.map(row=>({...row,finalReview:undefined})),agents,budget).passed,false);
 const falseAllow=rows.map(row=>row.expected==='REJECT'?{...row,allowed:true}:row);
 assert.equal(qualificationGate(falseAllow,checkout,agents,budget).passed,false);
});

test('PQL-02 one explicit followup inherits all measured calls and stays within the original total spend ceiling',t=>{
 const parent=(calls:number,cost:number)=>({calls,costMicrosUSD:cost,report:{complete:true,budget:{calls,initialCalls:0,stopped:false,unknownReservationMicrosUSD:0,
  receipts:Array.from({length:calls},()=>({status:'completed',usage:{total:1}}))}}});
 const parents=[parent(54,46338),parent(58,52725)];
 assert.deepEqual(conditionsFollowupLimits(parents),{priorCalls:112,priorCostMicrosUSD:99063,maxAdditionalCalls:64,maxAdditionalMicrosUSD:250000,
  maxGlobalNewCalls:192,maxGlobalNewMicrosUSD:500000});
 const folder=temporary(t),ownership=beginConditionsFollowup(folder,parents);
 assert.equal(ownership.previousNewCalls,112);assert.equal(ownership.previousNewCostMicrosUSD,99063);
 assert.equal(JSON.parse(fs.readFileSync(path.join(ownership.directory,'started.json'),'utf8')).allowance.maxAdditionalCalls,64);
 assert.throws(()=>beginConditionsFollowup(folder,parents));
 assert.throws(()=>conditionsFollowupLimits(parents.slice(1)));
 assert.throws(()=>conditionsFollowupLimits([parent(64,250001),parent(64,0)]));
 assert.equal(conditionsFollowupLimits([parent(64,199256),parent(64,0)]).priorCostMicrosUSD,199256);
 assert.throws(()=>conditionsFollowupLimits([parent(64,199257),parent(64,0)]));
 const unknown=structuredClone(parents);unknown[1].report.budget.unknownReservationMicrosUSD=1;assert.throws(()=>conditionsFollowupLimits(unknown));
 const stopped=structuredClone(parents);stopped[1].report.budget.stopped=true;assert.throws(()=>conditionsFollowupLimits(stopped));
 const calls=structuredClone(parents);calls[1].calls=1;assert.throws(()=>conditionsFollowupLimits(calls));
});
