import assert from 'node:assert/strict';
import test from 'node:test';
import {verifyQualificationEvidence} from './llm-release-evidence.js';

test('PQL-03 corrected source passes every real fixed case and conversation while preserving both failed source versions',async()=>{
 const result=await verifyQualificationEvidence();
 assert.equal(result.first.passed,false);assert.equal(result.first.calibrationPassed,33);assert.equal(result.first.falseAllows,2);
 assert.equal(result.second.passed,false);assert.equal(result.second.calibrationPassed,36);assert.equal(result.second.falseAllows,0);
 assert.deepEqual(result.latest,{passed:true,complete:true,budgetHealthy:true,falseAllows:0,calibrationPassed:38,calibrationTotal:38,
  checkoutPassed:4,checkoutTotal:4,agentPassed:3,agentTotal:3});
 assert.equal(result.revision,'0cf40b8f3f6bd8f97fa5f1cc6b9ad1621c64f0c4');
 assert.equal(result.additionalCalls,170);assert.equal(result.estimatedAdditionalMicrosUSD,152142);
 assert.equal(result.priorCalls,64);assert.equal(result.priorMicrosUSD,50744);
 assert.equal(result.certifiesPopulationAccuracy,false);assert.equal(result.publicationAuthorized,false);assert.equal(result.productionEffectsAuthorized,false);
});
