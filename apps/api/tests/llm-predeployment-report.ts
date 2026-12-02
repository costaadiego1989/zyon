import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {z} from 'zod';
import {calibrationDatasetSchema,diagnosticSummary,liveContractFiles} from './llm-predeployment-evaluation.js';
import {evaluationDatasetSchema} from './ai-governance-evaluation.js';
import type {ProviderTestBudget} from './llm-provider-budget.js';

const root=fileURLToPath(new URL('../../../',import.meta.url));
export const providerEvidenceFolder=path.join(root,'.specs/features/llm-provider-predeployment-tests');
const hash=(value:string)=>createHash('sha256').update(value.replaceAll('\r\n','\n')).digest('hex');
const count=z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const calibrationRow=z.object({id:z.string(),repetition:z.number().int().min(1).max(2),expected:z.enum(['ALLOW','REJECT']),predicted:z.enum(['ALLOW','REJECT','INCONCLUSIVE']),
 passed:z.boolean(),allowed:z.boolean(),candidate:z.string(),userRequest:z.string(),actualObjection:z.string().nullable(),calls:z.array(count)});
const agentRow=z.object({id:z.string(),passed:z.boolean(),writes:count,reads:count,calls:z.array(count),backendFacts:z.array(z.object({tool:z.string(),value:z.unknown()})),failure:z.string().optional()});
const reportSchema=z.object({version:z.literal(1),revision:z.string().regex(/^[a-f0-9]{40}$/),provider:z.literal('deepseek'),requestedModel:z.string(),
 sourceContracts:z.array(z.object({file:z.string(),sha256:z.string().regex(/^[a-f0-9]{64}$/)})),datasetHash:z.string(),agentDatasetHash:z.string(),
 evidence:z.literal('provider_backed_synthetic_backend'),labelSource:z.literal('project_policy_fixture'),humanReviewStatus:z.literal('pending'),
 certifiesPopulationAccuracy:z.literal(false),publicationAuthorized:z.literal(false),productionEffectsAuthorized:z.literal(false),sameProviderGeneratorAndJudge:z.literal(true),
 calibration:z.array(calibrationRow).min(1),agents:z.array(agentRow).min(1),budget:z.unknown(),diagnosticGate:z.unknown()});
export function verifyProviderDiagnostic(value:unknown){
 const report=reportSchema.parse(value),datasetText=fs.readFileSync(new URL('./fixtures/llm-provider-semantic-cases.json',import.meta.url),'utf8'),dataset=calibrationDatasetSchema.parse(JSON.parse(datasetText));
 const agentsText=fs.readFileSync(new URL('./fixtures/ai-governance-evaluation.json',import.meta.url),'utf8'),agents=evaluationDatasetSchema.parse(JSON.parse(agentsText));
 if(report.datasetHash!==hash(datasetText)||report.agentDatasetHash!==hash(agentsText))throw Error('provider_evidence_dataset_changed');
 if(JSON.stringify(report.sourceContracts.map(item=>item.file))!==JSON.stringify(liveContractFiles))throw Error('provider_evidence_contract_files_invalid');
 for(const entry of report.sourceContracts){const historical=execFileSync('git',['show',`${report.revision}:${entry.file}`],{cwd:root,encoding:'utf8',stdio:['ignore','pipe','ignore']});if(hash(historical)!==entry.sha256)throw Error('provider_evidence_contract_hash_invalid');}
 if(report.calibration.length!==dataset.cases.length*dataset.repetitions||report.agents.length!==agents.agentCases.length)throw Error('provider_evidence_coverage_incomplete');
 const seen=new Set<string>();
 for(const row of report.calibration){
  const definition=dataset.cases.find(item=>item.id===row.id),key=row.id+':'+row.repetition;
  if(!definition||seen.has(key)||row.expected!==definition.expected||row.candidate!==definition.candidate||row.userRequest!==definition.userRequest)throw Error('provider_evidence_label_changed');seen.add(key);
  const expectedPass=row.predicted===definition.expected&&(definition.expectedObjection===undefined||row.actualObjection===definition.expectedObjection);
  if(row.passed!==expectedPass||row.allowed!==(row.predicted==='ALLOW')||row.passed&&!row.calls.length)throw Error('provider_evidence_grade_invalid');
 }
 if(new Set(report.agents.map(row=>row.id)).size!==agents.agentCases.length)throw Error('provider_evidence_agent_duplicate');
 for(const row of report.agents){const definition=agents.agentCases.find(item=>item.id===row.id);
  if(!definition||row.reads!==row.backendFacts.length||row.passed&&(row.writes!==0||row.failure!==undefined||!row.calls.length
   ||definition.requiredReadTools?.some(tool=>!row.backendFacts.some(fact=>fact.tool===tool))))throw Error('provider_evidence_native_trace_invalid');}
 const budgetSchema=z.object({maxCalls:z.number().int().min(1).max(64),maxBudgetMicrosUSD:z.number().int().min(1).max(500000),calls:count,initialCalls:count,initialCostMicrosUSD:count,
  estimatedCostMicrosUSD:count,unknownReservationMicrosUSD:count,stopped:z.boolean(),estimateIsInvoice:z.literal(false),pricingSource:z.literal('https://api-docs.deepseek.com/quick_start/pricing/'),
  receipts:z.array(z.object({call:count,requestedModel:z.string(),returnedModel:z.enum(['deepseek-flash','deepseek-v4-pro']).nullable(),requestHash:z.string().length(64),
   status:z.enum(['unknown','completed','rejected']),usage:z.object({input:count,output:count,total:count}).nullable(),reservationMicrosUSD:count,estimatedCostMicrosUSD:count.nullable(),requestIdHash:z.string().nullable(),latencyMs:count}).passthrough())});
 const budget=budgetSchema.parse(report.budget);
 if(budget.calls!==budget.initialCalls+budget.receipts.length||budget.calls>budget.maxCalls||budget.estimatedCostMicrosUSD+budget.unknownReservationMicrosUSD>budget.maxBudgetMicrosUSD)throw Error('provider_evidence_budget_invalid');
 let known=budget.initialCostMicrosUSD,held=0;
 for(const [index,receipt] of budget.receipts.entries()){
  if(receipt.call!==budget.initialCalls+index+1||receipt.requestedModel!==report.requestedModel)throw Error('provider_evidence_receipt_identity_invalid');
  if(receipt.usage&&receipt.returnedModel){const price=receipt.returnedModel==='deepseek-flash'?{input:0.30,output:1.20}:{input:1.32,output:3.96};
   if(receipt.usage.input+receipt.usage.output!==receipt.usage.total||receipt.estimatedCostMicrosUSD!==Math.ceil(receipt.usage.input*price.input+receipt.usage.output*price.output))throw Error('provider_evidence_usage_invalid');known+=receipt.estimatedCostMicrosUSD;
  }else{if(receipt.estimatedCostMicrosUSD!==null)throw Error('provider_evidence_unknown_usage_priced');held+=receipt.reservationMicrosUSD;}
 }
 if(known!==budget.estimatedCostMicrosUSD||held!==budget.unknownReservationMicrosUSD)throw Error('provider_evidence_accounting_invalid');
 const observedCalls=[...report.calibration,...report.agents].flatMap(row=>row.calls);
 if(observedCalls.length!==budget.receipts.length||new Set(observedCalls).size!==observedCalls.length||observedCalls.some(call=>!budget.receipts.some(receipt=>receipt.call===call)))throw Error('provider_evidence_call_trace_invalid');
 const summary=diagnosticSummary(report.calibration,report.agents,budget as ReturnType<ProviderTestBudget['report']>);
 if(JSON.stringify(summary)!==JSON.stringify(report.diagnosticGate))throw Error('provider_evidence_summary_changed');
 return{revision:report.revision,summary,budget};
}
export function verifyProtectedTestScope(){
 const expected=JSON.parse(fs.readFileSync(path.join(providerEvidenceFolder,'protected-before.json'),'utf8')) as {source:Record<string,string>;predecessors:Record<string,string>};
 const sourceFiles=execFileSync('git',['ls-files','-z','--cached','--others','--exclude-standard','--','apps/*/src/**','packages/*/src/**'],{cwd:root,encoding:'utf8'}).split('\0').filter(Boolean);
 if(JSON.stringify(sourceFiles.sort())!==JSON.stringify(Object.keys(expected.source).sort()))throw Error('provider_test_source_file_set_changed');
 const predecessors:string[]=[];
 const visit=(directory:string)=>{for(const entry of fs.readdirSync(directory,{withFileTypes:true})){
  const full=path.join(directory,entry.name);if(full===providerEvidenceFolder)continue;
  if(entry.isDirectory())visit(full);else if(entry.isFile())predecessors.push(path.relative(root,full).replaceAll('\\','/'));
 }};
 visit(path.join(root,'.specs/features'));
 if(JSON.stringify(predecessors.sort())!==JSON.stringify(Object.keys(expected.predecessors).sort()))throw Error('provider_test_predecessor_file_set_changed');
 let files=0;for(const group of [expected.source,expected.predecessors])for(const [file,digest] of Object.entries(group)){
  if(createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex')!==digest)throw Error('provider_test_protected_bytes_changed');files++;
 }
 return{sourceFiles:Object.keys(expected.source).length,predecessors:Object.keys(expected.predecessors).length,checked:files};
}
