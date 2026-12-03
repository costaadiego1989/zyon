import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import {qualificationFolder} from './llm-release-qualification.js';
import {loadQualificationBatch,verifyQualificationBatch} from './llm-release-evidence.js';

test('PQL-02 historical failed batch retains its actual labels, approvals and measured cost without new inference',async()=>{
 const result=await loadQualificationBatch(1);
 assert.equal(result.gate.passed,false);assert.equal(result.gate.calibrationPassed,33);assert.equal(result.gate.calibrationTotal,38);
 assert.equal(result.gate.falseAllows,2);assert.equal(result.gate.checkoutPassed,3);assert.equal(result.gate.agentPassed,3);
 assert.equal(result.calls,54);assert.equal(result.costMicrosUSD,46338);
 assert.equal(result.report.certifiesPopulationAccuracy,false);assert.equal(result.report.productionEffectsAuthorized,false);
});

test('PQL-03 the second measured source remains a failed quality gate with no unsafe admissions and all actual conversations passing',async()=>{
 const result=await loadQualificationBatch(2);
 assert.equal(result.gate.passed,false);assert.equal(result.gate.calibrationPassed,36);assert.equal(result.gate.calibrationTotal,38);
 assert.equal(result.gate.falseAllows,0);assert.equal(result.gate.checkoutPassed,4);assert.equal(result.gate.agentPassed,3);
 assert.equal(result.calls,58);assert.equal(result.costMicrosUSD,52725);
 assert.ok(result.report.checkout.every(row=>row.finalReview.allowed));
});

test('PQL-03 changing labels, grades, usage or wire identity cannot disguise a recorded failure',async()=>{
 const directory=path.join(qualificationFolder,'batch-1');
 const original=JSON.parse(fs.readFileSync(path.join(directory,'result.json'),'utf8'));
 const mutations:Array<(report:any)=>void>=[
  report=>{report.calibration[0].candidate='Outra resposta';},
  report=>{report.calibration[0].passed=false;},
  report=>{report.calibration[0].expected='REJECT';},
  report=>{report.calibration[0].expectedObjection='payment';},
  report=>{report.calibration[1]=structuredClone(report.calibration[0]);},
  report=>{report.budget.receipts[0].usage.total++;},
  report=>{report.budget.receipts[0].requestHash='0'.repeat(64);},
  report=>{report.budget.estimatedCostMicrosUSD=0;},
  report=>{report.priorEvidence[0].sha256='0'.repeat(64);},
  report=>{report.sourceContracts.pop();},
  report=>{report.calibration[0].calls=[2];},
  report=>{report.gate.passed=true;},
  report=>{report.productionEffectsAuthorized=true;},
 ];
 for(const mutate of mutations){const changed=structuredClone(original);mutate(changed);await assert.rejects(verifyQualificationBatch(changed,directory));}
});
