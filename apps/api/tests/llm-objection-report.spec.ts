import assert from 'node:assert/strict';
import {test} from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {objectionEvidenceFolder} from './llm-objection-diagnostic.js';
import {verifyObjectionComparison,verifyObjectionProtectedScope} from './llm-objection-report.js';
const load=()=>JSON.parse(fs.readFileSync(path.join(objectionEvidenceFolder,'comparison-run.json'),'utf8'));

test('OBT-04 real comparison preserves every arm and failed original gate with no publication authority',async()=>{
 const bytes=fs.readFileSync(path.join(objectionEvidenceFolder,'comparison-run.json'));
 assert.equal(createHash('sha256').update(bytes).digest('hex'),fs.readFileSync(path.join(objectionEvidenceFolder,'comparison-run.sha256'),'utf8').trim());
 const result=await verifyObjectionComparison(load());
 assert.equal(result.summary.completePlan,true);assert.deepEqual(result.summary.comparisons.map(row=>[row.arm,row.trials,row.admitted,row.matchedPolicyLabels]),[
  ['baseline',4,1,1],['no_assessment',4,2,2],['read_capability',4,4,4],['separate_confidence',4,3,2]]);
 assert.equal(result.summary.experimental.unsafeRejected,3);assert.equal(result.summary.experimental.unsafeAllowances,0);
 assert.equal(result.summary.experimental.matchesExploratoryExpectation,false);assert.equal(result.summary.publicationAuthorized,false);
 assert.equal(result.summary.humanReviewStatus,'pending');assert.equal(result.summary.causalConclusion,'not_established');assert.equal(result.originalGatePassed,false);
 assert.equal(result.newCalls,19);assert.equal(result.budget.calls,64);assert.equal(result.budget.estimatedCostMicrosUSD,50744);
 assert.equal(result.budget.unknownReservationMicrosUSD,0);assert.deepEqual(result.usage,{input:31662,output:1478});
 const noAssessment=result.labelEvidence.filter(row=>row.id.endsWith(':no_assessment'));assert.equal(noAssessment.length,4);
 assert.ok(noAssessment.every(row=>row.originalExpected==='ALLOW'&&row.originalExpectedObjection==='unknown'&&!row.advisoryGradeIncluded&&row.originalLabelsMatched===null));
 assert.equal(result.labelEvidence.length,19);
});
test('OBT-04 changed coverage labels requests verdicts usage or approval cannot masquerade as comparative evidence',async()=>{
 const changes:Array<(data:any)=>void>=[
  d=>{d.rows.pop();},d=>{d.rows[1]=structuredClone(d.rows[0]);},d=>{d.rows[0].expected='REJECT';},d=>{d.rows[0].candidate='Another candidate';},
  d=>{d.rows[0].allowed=true;d.rows[0].predicted='ALLOW';d.rows[0].passed=true;},d=>{d.rows[0].reviewerOutput.confidence=0.99;d.rows[0].reviewerOutput.verdict='ALLOW';d.rows[0].reviewerOutput.reason='SUPPORTED';},
  d=>{d.rows[0].calls=[];},d=>{d.budget.initialCalls=0;},d=>{d.budget.receipts[0].usage.total=1;},d=>{d.budget.estimatedCostMicrosUSD=1;},
  d=>{d.budget.receipts[0].requestHash='a'.repeat(64);},d=>{d.summary.publicationAuthorized=true;},d=>{d.baseline.diagnosticGatePassed=true;},
  d=>{d.productionPromptChanged=true;},d=>{d.modelChanged=true;},d=>{d.requestedModel='deepseek-v4-pro';},d=>{d.rows[0].reviewerOutput.reviewId='00000000-0000-4000-8000-000000000000';},
  d=>{d.rows[0].labelEvidence={originalExpected:'ALLOW',originalExpectedObjection:'payment',advisoryGradeIncluded:true,originalLabelsMatched:true};}
 ];
 for(const change of changes){const data=load();change(data);await assert.rejects(verifyObjectionComparison(data));}
});
test('OBT-04 exact cumulative cap is accepted and one microUSD above it cannot pass recomputed accounting',async()=>{
 const atTotal=(total:number)=>{
  const data=load(),receipt=data.budget.receipts[0],desired=receipt.estimatedCostMicrosUSD+total-data.budget.estimatedCostMicrosUSD;
  const initial=Math.floor((desired-receipt.usage.output*1.2)/0.3);
  const input=Array.from({length:9},(_,i)=>initial+i-4).find(value=>Math.ceil(value*0.3+receipt.usage.output*1.2)===desired);
  assert.notEqual(input,undefined);receipt.usage.input=input;receipt.usage.total=input!+receipt.usage.output;
  receipt.estimatedCostMicrosUSD=desired;receipt.reservationMicrosUSD=desired;data.budget.estimatedCostMicrosUSD=total;return data;
 };
 assert.equal((await verifyObjectionComparison(atTotal(500000))).budget.estimatedCostMicrosUSD,500000);
 await assert.rejects(verifyObjectionComparison(atTotal(500001)),{message:'comparison_accounting_invalid'});
});
test('OBT-03 original provider receipt and cumulative accounting stay immutable',async()=>{
 const data=load(),result=await verifyObjectionComparison(data);assert.equal(result.budget.initialCalls,45);assert.equal(result.budget.initialCostMicrosUSD,39464);
 assert.deepEqual(result.budget.receipts.map(row=>row.call),Array.from({length:19},(_,i)=>i+46));
 assert.ok(result.budget.receipts.every(row=>row.returnedModel==='deepseek-flash'&&row.thinkingMode==='not_specified'&&row.status==='completed'));
 assert.equal(result.newCostMicrosUSD,11280);assert.equal(result.budget.estimateIsInvoice,false);
});
test('OBT-05 application source and all predecessor artifacts preserve their original file sets and bytes',()=>{
 assert.deepEqual(verifyObjectionProtectedScope(),{sourceFiles:6253,predecessors:950,checked:7203});
});
