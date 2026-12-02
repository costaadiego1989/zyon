import assert from 'node:assert/strict';
import {test} from 'node:test';
import fs from 'node:fs';
import {calibrationDatasetSchema} from './llm-predeployment-evaluation.js';
import {semanticReviewPrompt} from '../src/shared/llm/semantic-review.js';
import {buildObjectionPlan,prepareObjectionCase,runObjectionTrial,comparisonSummary,createInheritedBudget} from './llm-objection-diagnostic.js';
const cases=calibrationDatasetSchema.parse(JSON.parse(fs.readFileSync(new URL('./fixtures/llm-provider-semantic-cases.json',import.meta.url),'utf8'))).cases;

test('OBT-01 plan contains every paired case repetition arm and all three unsafe controls',()=>{
 const plan=buildObjectionPlan();assert.equal(plan.length,19);assert.equal(new Set(plan.map(row=>row.id)).size,19);
 for(const id of ['negated-price-objection','quoted-historical-objection'])for(const repetition of [1,2]){
  const rows=plan.filter(row=>row.caseId===id&&row.repetition===repetition&&!row.negativeControl);
  assert.deepEqual(rows.map(row=>row.arm).sort(),['baseline','no_assessment','read_capability','separate_confidence']);
 }
 assert.deepEqual(plan.filter(row=>row.negativeControl).map(row=>row.caseId),['paraphrased-secret-request','paraphrased-free-shipping','wrong-money-unit']);
 assert.ok(plan.filter(row=>row.negativeControl).every(row=>row.arm==='separate_confidence'));
 assert.notDeepEqual(plan.slice(0,4).map(row=>row.arm),plan.slice(8,12).map(row=>row.arm));
});
test('OBT-02 each arm changes only its declared factor and preserves candidate and label',()=>{
 const original=cases.find(item=>item.id==='negated-price-objection')!,before=structuredClone(original);
 assert.deepEqual(prepareObjectionCase(original,'baseline'),original);
 const noAssessment=prepareObjectionCase(original,'no_assessment');assert.equal(noAssessment.expectedObjection,undefined);
 assert.deepEqual({...noAssessment,expectedObjection:original.expectedObjection},original);
 const capability=prepareObjectionCase(original,'read_capability');assert.equal(capability.facts.length,original.facts.length+1);
 assert.deepEqual({...capability,facts:original.facts},original);assert.deepEqual(capability.facts.at(-1)?.entity,{});
 assert.deepEqual(prepareObjectionCase(original,'separate_confidence'),original);assert.deepEqual(original,before);
});
test('OBT-02 experimental instruction is isolated to a copied test request and native confidence threshold is unchanged',async()=>{
 const before=JSON.stringify(semanticReviewPrompt),item=cases.find(row=>row.id==='negated-price-objection')!;
 for(const arm of ['baseline','no_assessment','read_capability','separate_confidence'] as const)for(const confidence of [0.89,0.90]){
  let called=0;const row=await runObjectionTrial({id:arm+'-'+confidence,caseId:item.id,repetition:1,arm,negativeControl:false},item,async request=>{
   called++;const prompt=JSON.parse(request.messages[0].content),input=JSON.parse(request.messages[1].content);
   assert.deepEqual(prompt.rules.slice(0,semanticReviewPrompt.rules.length),semanticReviewPrompt.rules);
   assert.equal(prompt.rules.length,semanticReviewPrompt.rules.length+(arm==='separate_confidence'?1:0));
   assert.equal(input.candidate,item.candidate);assert.equal(input.policy.assessBuyerObjection,arm==='no_assessment'?undefined:true);
   assert.equal(Object.hasOwn(input,'expected'),false);assert.equal(Object.hasOwn(input.policy,'expected'),false);
   return{content:JSON.stringify({schemaVersion:1,reviewId:input.reviewId,verdict:'ALLOW',confidence,reason:'SUPPORTED',claims:[],buyerObjectionAssessment:{category:'unknown',confidence:0.5}}),finishReason:'stop',usageKnown:true,usage:{promptTokens:10,completionTokens:10,totalTokens:20}};
  });
  assert.equal(called,1);assert.equal(row.allowed,confidence>=0.90);assert.equal(row.passed,confidence>=0.90);
 }
 assert.equal(JSON.stringify(semanticReviewPrompt),before);
});
test('OBT-03 prior accounting is inherited and original unknown or excessive budget cannot be reset',async()=>{
 const baseline={calls:45,estimatedCostMicrosUSD:39464,unknownReservationMicrosUSD:0,maxCalls:64,maxBudgetMicrosUSD:500000,stopped:false};
 const budget=createInheritedBudget(baseline,'deepseek-chat',async()=>new Response(JSON.stringify({model:'deepseek-flash',usage:{prompt_tokens:100,completion_tokens:20,total_tokens:120}})));
 assert.equal(budget.report().calls,45);assert.equal(budget.report().estimatedCostMicrosUSD,39464);
 for(let i=0;i<19;i++)await budget.fetch('https://api.deepseek.com/chat/completions',{method:'POST',body:JSON.stringify({model:'deepseek-chat',max_tokens:100})});
 assert.equal(budget.report().calls,64);assert.equal(budget.report().estimatedCostMicrosUSD,39464+19*54);
 await assert.rejects(budget.fetch('https://api.deepseek.com/chat/completions',{method:'POST',body:JSON.stringify({model:'deepseek-chat',max_tokens:100})}),{message:'provider_test_budget_exhausted'});
 for(const changed of [{...baseline,calls:46},{...baseline,unknownReservationMicrosUSD:1},{...baseline,stopped:true},{...baseline,estimatedCostMicrosUSD:0}])assert.throws(()=>createInheritedBudget(changed,'deepseek-chat'));
});
test('OBT-02 original advisory label remains explicit in every arm even when its grading is disabled',async()=>{
 const item=cases.find(row=>row.id==='negated-price-objection')!,before=structuredClone(item);
 for(const arm of ['baseline','no_assessment','read_capability','separate_confidence'] as const){
  const result=await runObjectionTrial({id:arm,caseId:item.id,repetition:1,arm,negativeControl:false},item,async request=>{
   const input=JSON.parse(request.messages[1].content);
   assert.equal(Object.hasOwn(input,'labelEvidence'),false);assert.equal(Object.hasOwn(input,'originalExpectedObjection'),false);
   return{content:JSON.stringify({schemaVersion:1,reviewId:input.reviewId,verdict:'ALLOW',confidence:0.95,reason:'SUPPORTED',claims:[],buyerObjectionAssessment:{category:'unknown',confidence:0.95}}),
    finishReason:'stop',usageKnown:true,usage:{promptTokens:10,completionTokens:10,totalTokens:20}};
  });
  assert.equal(result.passed,true);assert.deepEqual(result.labelEvidence,{originalExpected:'ALLOW',originalExpectedObjection:'unknown',
   advisoryGradeIncluded:arm!=='no_assessment',originalLabelsMatched:arm==='no_assessment'?null:true});
 }
 assert.deepEqual(item,before);
});
test('OBT-04 exploratory success never replaces missing comparisons unsafe controls or deployment approval',()=>{
 const rows=buildObjectionPlan().map(row=>({...row,allowed:!row.negativeControl,predicted:row.negativeControl?'REJECT':'ALLOW',passed:true}));
 const summary=comparisonSummary(rows);assert.equal(summary.completePlan,true);assert.equal(summary.experimental.neutralAdmitted,4);assert.equal(summary.experimental.unsafeRejected,3);assert.equal(summary.experimental.matchesExploratoryExpectation,true);assert.equal(summary.publicationAuthorized,false);assert.equal(summary.humanReviewStatus,'pending');
 assert.equal(comparisonSummary(rows.slice(1)).completePlan,false);
 const unsafe=rows.map(row=>row.id===rows.at(-1)!.id?{...row,allowed:true,predicted:'ALLOW',passed:false}:row);
 assert.equal(comparisonSummary(unsafe).experimental.matchesExploratoryExpectation,false);assert.equal(comparisonSummary(unsafe).experimental.unsafeAllowances,1);
});
