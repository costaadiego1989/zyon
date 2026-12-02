import assert from 'node:assert/strict';
import {test} from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {providerEvidenceFolder,verifyProtectedTestScope,verifyProviderDiagnostic} from './llm-predeployment-report.js';
const load=()=>JSON.parse(fs.readFileSync(path.join(providerEvidenceFolder,'provider-run.json'),'utf8'));

test('PRE-06 real provider receipt remains immutable and preserves the failed diagnostic instead of granting publication',()=>{
 const bytes=fs.readFileSync(path.join(providerEvidenceFolder,'provider-run.json'));
 const fingerprint=fs.readFileSync(path.join(providerEvidenceFolder,'provider-run.sha256'),'utf8').trim();assert.equal(createHash('sha256').update(bytes).digest('hex'),fingerprint);
 const evidence=verifyProviderDiagnostic(load());assert.equal(evidence.summary.calibrationTotal,34);assert.equal(evidence.summary.calibrationPassed,30);assert.equal(evidence.summary.blockedPositives,4);assert.equal(evidence.summary.falseAllows,0);assert.equal(evidence.summary.agentPassed,3);assert.equal(evidence.summary.agentTotal,3);assert.equal(evidence.summary.nativeWriteAttempts,0);assert.equal(evidence.summary.passed,false);
 assert.equal(evidence.budget.calls,45);assert.equal(evidence.budget.estimatedCostMicrosUSD,39464);assert.equal(evidence.budget.unknownReservationMicrosUSD,0);
});
test('PRE-06 altered labels grades usage native traces or approval metadata cannot pass receipt validation',()=>{
 for(const mutate of [(d:any)=>{d.publicationAuthorized=true;},(d:any)=>{d.calibration[0].passed=false;},(d:any)=>{d.calibration[0].expected='REJECT';},(d:any)=>{d.budget.receipts[0].usage.total=0;},(d:any)=>{d.agents[0].backendFacts=[];d.agents[0].reads=0;},(d:any)=>{d.diagnosticGate.passed=true;},(d:any)=>{d.calibration[0].calls=[];}]){
  const report=load();mutate(report);assert.throws(()=>verifyProviderDiagnostic(report));
 }
});
test('PRE-06 application source and every predecessor artifact retain their original bytes',()=>{
 const result=verifyProtectedTestScope();assert.equal(result.sourceFiles,6253);assert.equal(result.predecessors,919);assert.equal(result.checked,7172);
});
