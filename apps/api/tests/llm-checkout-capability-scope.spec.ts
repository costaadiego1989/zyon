import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {checkoutCapabilityFolder,loadCheckoutCapabilitySnapshot,verifyCheckoutCapabilityScope} from './llm-checkout-capability-scope.js';
import {providerEvidenceFolder,verifyProviderDiagnostic} from './llm-predeployment-report.js';
import {objectionEvidenceFolder} from './llm-objection-diagnostic.js';
import {verifyObjectionComparison} from './llm-objection-report.js';
import {expandedTestPlan} from './run-llm-expanded-tests.mjs';

test('RDC-05 every predecessor and unrelated source keeps its original set and bytes',()=>{
 assert.deepEqual(verifyCheckoutCapabilityScope(),{sourceFiles:6256,unchangedSourceFiles:6249,ownedSourceFiles:7,predecessors:984,checked:7233});
 const changed=loadCheckoutCapabilitySnapshot();changed.predecessors[Object.keys(changed.predecessors)[0]]='0'.repeat(64);
 assert.throws(()=>verifyCheckoutCapabilityScope(changed),{message:'checkout_capability_protected_bytes_changed'});
 const omitted=loadCheckoutCapabilitySnapshot();delete omitted.source[Object.keys(omitted.source)[0]];
 assert.throws(()=>verifyCheckoutCapabilityScope(omitted),{message:'checkout_capability_protected_file_set_changed'});
});
test('RDC-05 immutable real-provider records retain the failed gate and exhausted original allowance',async()=>{
 for(const [folder,name] of [[providerEvidenceFolder,'provider-run'],[objectionEvidenceFolder,'comparison-run']]){
  const bytes=fs.readFileSync(path.join(folder,name+'.json'));
  assert.equal(createHash('sha256').update(bytes).digest('hex'),fs.readFileSync(path.join(folder,name+'.sha256'),'utf8').trim());
 }
 const original=verifyProviderDiagnostic(JSON.parse(fs.readFileSync(path.join(providerEvidenceFolder,'provider-run.json'),'utf8')));
 assert.equal(original.summary.passed,false);assert.equal(original.summary.calibrationPassed,30);assert.equal(original.summary.calibrationTotal,34);
 const comparison=await verifyObjectionComparison(JSON.parse(fs.readFileSync(path.join(objectionEvidenceFolder,'comparison-run.json'),'utf8')));
 assert.equal(comparison.originalGatePassed,false);assert.equal(comparison.budget.calls,64);assert.equal(comparison.budget.estimatedCostMicrosUSD,50744);
 assert.equal(comparison.summary.publicationAuthorized,false);assert.equal(comparison.summary.humanReviewStatus,'pending');
 assert.equal(fs.existsSync(path.join(checkoutCapabilityFolder,'provider-run.json')),false);
});
test('RDC-05 portable native suites and corrected legacy guard are registered once without local artifact dependence',()=>{
 const files=expandedTestPlan().flatMap(group=>group.files);
 for(const file of ['apps/api/src/modules/checkout/domain/services/checkout-review-capabilities.spec.ts',
  'apps/api/src/modules/checkout/infrastructure/adapters/read-capabilities.spec.ts','apps/api/src/modules/checkout/__tests__/contextual-review.spec.ts']){
  assert.equal(files.filter(item=>item===file).length,1);
 }
 assert.equal(files.includes('apps/api/tests/llm-checkout-capability-scope.spec.ts'),false);
});
