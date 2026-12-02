import assert from 'node:assert/strict';
import {test} from 'node:test';
import {closureAudit,closureArchiveHashes} from './llm-audit-closure.mjs';
import {reviewedObjectionAudit} from './llm-reviewed-objection-audit.mjs';
import {expandedTestPlan} from './run-llm-expanded-tests.mjs';

test('CLS-06 every discovered current AI surface has explicit consumer/control/effect disposition',()=>{
 const report=closureAudit({persist:true});
 assert.ok(report.discovery.discoveredFiles>40);assert.deepEqual(report.discovery.unreviewed,[]);assert.deepEqual(report.confirmedOpenFindings,[]);
 assert.equal(new Set(report.dispositions.map((row:any)=>row.file)).size,report.dispositions.length);
 for(const row of report.dispositions){assert.equal(row.present,true,row.file);assert.equal(row.proofPresent,true,row.proof);assert.ok(row.control.length>60,row.file);assert.equal(row.proofIsLocationNotExecution,true);}
 assert.deepEqual(report.originalFindings.map((row:any)=>row.id),Array.from({length:19},(_,i)=>'R'+(i+1)));
 for(const finding of report.originalFindings){assert.equal(finding.check,'C'+finding.id.slice(1));if(finding.historicalResult!==null){assert.equal(finding.historicalResult,'pass',finding.id);assert.equal(finding.status,'closed_in_predecessor');}else assert.equal(finding.status,'historical_proof_unavailable');}
 assert.equal(report.semanticAccuracy,'not_evaluated');assert.equal(report.inventory.occurrencesAreDefects,false);assert.equal(report.inventory.outsideConsumerSyntaxIsSemanticClosure,false);assert.ok(report.inventory.syntaxOccurrencesOutsideTracedConsumers>0);
});
test('CLS-06 fresh audit and predecessor regression cannot rewrite revision-bound archives',()=>{
 const before=closureArchiveHashes();reviewedObjectionAudit({persist:true});assert.deepEqual(closureArchiveHashes(),before);
 closureAudit({persist:true});assert.deepEqual(closureArchiveHashes(),before);
});
test('CLS-06 all new native consumer suites are registered once and old mapper scenarios retained',()=>{
 const files=expandedTestPlan().flatMap((group:any)=>group.files);
 for(const suffix of ['legacy-gateway.spec.ts','planning-mode.spec.ts','responses-boundary.spec.ts','structured-column-mapping.spec.ts','llm-column-mapper.adapter.spec.ts','composite-column-mapper.adapter.spec.ts','process-spreadsheet-import.use-case.spec.ts','llm-audit-closure.spec.ts'])assert.equal(files.filter((file:string)=>file.endsWith(suffix)).length,1,suffix);
 assert.equal(files.some((file:string)=>file.endsWith('.live.spec.ts')),false);assert.equal(new Set(files).size,files.length);
});
