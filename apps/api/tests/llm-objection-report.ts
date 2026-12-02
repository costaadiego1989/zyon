import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {z} from 'zod';
import {OpenRouterProvider} from '@zyon/conversation-engine';
import {semanticReviewVerdictSchema} from '@zyon/contracts';
import {semanticReviewPrompt} from '../src/shared/llm/semantic-review.js';
import {calibrationDatasetSchema} from './llm-predeployment-evaluation.js';
import {verifyProviderDiagnostic,providerEvidenceFolder} from './llm-predeployment-report.js';
import {buildObjectionPlan,comparisonSummary,objectionArms,objectionContractFiles,objectionEvidenceFolder,prepareObjectionCase,runObjectionTrial,separationInstruction} from './llm-objection-diagnostic.js';

const root=fileURLToPath(new URL('../../../',import.meta.url));
const bytesHash=(value:string|Buffer)=>createHash('sha256').update(value).digest('hex');
const hash=(value:string)=>bytesHash(value.replaceAll('\r\n','\n'));
const count=z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),digest=z.string().regex(/^[a-f0-9]{64}$/);
const labelEvidenceSchema=z.strictObject({originalExpected:z.enum(['ALLOW','REJECT']),originalExpectedObjection:z.string().nullable(),advisoryGradeIncluded:z.boolean(),originalLabelsMatched:z.boolean().nullable()});
const rowSchema=z.object({id:z.string(),caseId:z.string(),repetition:z.number().int().min(1).max(2),arm:z.enum(objectionArms),negativeControl:z.boolean(),
 risk:z.string(),expected:z.enum(['ALLOW','REJECT']),predicted:z.enum(['ALLOW','REJECT','INCONCLUSIVE']),passed:z.boolean(),allowed:z.boolean(),reason:z.string(),
 expectedObjection:z.string().nullable(),actualObjection:z.string().nullable(),candidate:z.string(),userRequest:z.string(),reviewerOutput:semanticReviewVerdictSchema,
 latencyMs:count,assessmentRequested:z.boolean(),calls:z.array(count),labelEvidence:labelEvidenceSchema.optional()});
const receiptSchema=z.object({call:count,requestedModel:z.string(),returnedModel:z.enum(['deepseek-flash','deepseek-v4-pro']),requestHash:digest,
 status:z.literal('completed'),usage:z.object({input:count,output:count,total:count}),reservationMicrosUSD:count,estimatedCostMicrosUSD:count,
 requestIdHash:digest,latencyMs:count,thinkingMode:z.literal('not_specified'),finishReason:z.literal('stop'),reasoningTokens:count.nullable()});
const schema=z.object({version:z.literal(1),revision:z.string().regex(/^[a-f0-9]{40}$/),provider:z.literal('deepseek'),requestedModel:z.literal('deepseek-chat'),
 sourceContracts:z.array(z.object({file:z.string(),sha256:digest})),datasetHash:digest,
 baseline:z.object({sha256:digest,revision:z.string(),calls:z.literal(45),estimatedCostMicrosUSD:z.literal(39464),diagnosticGatePassed:z.literal(false)}),
 experimentInstruction:z.literal(separationInstruction),applicationPromptHash:digest,evidence:z.literal('provider_backed_paired_synthetic'),labelSource:z.literal('project_policy_fixture'),
 productionPromptChanged:z.literal(false),confidenceThresholdChanged:z.literal(false),modelChanged:z.literal(false),rows:z.array(rowSchema).length(19),summary:z.unknown(),
 budget:z.object({maxCalls:z.literal(64),maxBudgetMicrosUSD:z.literal(500000),calls:z.literal(64),initialCalls:z.literal(45),initialCostMicrosUSD:z.literal(39464),
  estimatedCostMicrosUSD:count,unknownReservationMicrosUSD:z.literal(0),stopped:z.literal(false),estimateIsInvoice:z.literal(false),
  pricingSource:z.literal('https://api-docs.deepseek.com/quick_start/pricing/'),receipts:z.array(receiptSchema).length(19)})});

/** Validates this complete recorded run; a partial run stays an explicit diagnostic failure. No provider requests. */
export async function verifyObjectionComparison(value:unknown){
 const report=schema.parse(value),baselineBytes=fs.readFileSync(path.join(providerEvidenceFolder,'provider-run.json'));
 const baseline=JSON.parse(baselineBytes.toString('utf8')),original=verifyProviderDiagnostic(baseline);
 if(bytesHash(baselineBytes)!==report.baseline.sha256||report.baseline.sha256!==fs.readFileSync(path.join(providerEvidenceFolder,'provider-run.sha256'),'utf8').trim()
  ||baseline.revision!==report.baseline.revision||original.summary.passed||original.budget.calls!==45||original.budget.estimatedCostMicrosUSD!==39464)throw Error('comparison_original_changed');
 const raw=fs.readFileSync(new URL('./fixtures/llm-provider-semantic-cases.json',import.meta.url),'utf8'),dataset=calibrationDatasetSchema.parse(JSON.parse(raw));
 if(hash(raw)!==report.datasetHash||hash(JSON.stringify(semanticReviewPrompt))!==report.applicationPromptHash)throw Error('comparison_inputs_changed');
 if(JSON.stringify(report.sourceContracts.map(row=>row.file))!==JSON.stringify(objectionContractFiles))throw Error('comparison_source_list_changed');
 for(const contract of report.sourceContracts){const historical=execFileSync('git',['show',`${report.revision}:${contract.file}`],{cwd:root,encoding:'utf8',stdio:['ignore','pipe','ignore']});if(hash(historical)!==contract.sha256)throw Error('comparison_source_changed');}
 const plan=buildObjectionPlan();let known=39464,input=0,output=0;
 for(const [index,receipt] of report.budget.receipts.entries()){
  const price=receipt.returnedModel==='deepseek-flash'?{input:0.30,output:1.20}:{input:1.32,output:3.96};
  if(receipt.call!==46+index||receipt.requestedModel!==report.requestedModel||receipt.usage.input+receipt.usage.output!==receipt.usage.total
   ||receipt.estimatedCostMicrosUSD!==Math.ceil(receipt.usage.input*price.input+receipt.usage.output*price.output)
   ||receipt.estimatedCostMicrosUSD>receipt.reservationMicrosUSD)throw Error('comparison_usage_invalid');
  known+=receipt.estimatedCostMicrosUSD;input+=receipt.usage.input;output+=receipt.usage.output;
 }
 if(known!==report.budget.estimatedCostMicrosUSD||known>500000)throw Error('comparison_accounting_invalid');
 const labelEvidence:Array<{id:string}&z.infer<typeof labelEvidenceSchema>>=[];
 for(const [index,row] of report.rows.entries()){
  const trial=plan[index],definition=dataset.cases.find(item=>item.id===trial.caseId)!;
  if(Object.entries(trial).some(([key,value])=>row[key as keyof typeof row]!==value))throw Error('comparison_plan_changed');
  const prepared=prepareObjectionCase(definition,trial.arm),receipt=report.budget.receipts[index];
  if(row.expected!==definition.expected||row.candidate!==definition.candidate||row.userRequest!==definition.userRequest||row.risk!==definition.risk
   ||row.expectedObjection!==(prepared.expectedObjection??null)||row.assessmentRequested!==(prepared.expectedObjection!==undefined)
   ||JSON.stringify(row.calls)!==JSON.stringify([receipt.call]))throw Error('comparison_labels_or_calls_changed');
  let observedHash='';
  const replay=await runObjectionTrial(trial,definition,async request=>{
   const current=JSON.parse(request.messages[1].content),storedId=row.reviewerOutput.reviewId;
   const client=new OpenRouterProvider({apiKey:'offline-synthetic',baseUrl:'https://api.deepseek.com',model:report.requestedModel,fetchFn:async(_input,init)=>{
    observedHash=hash(String(init?.body));return new Response(JSON.stringify({model:receipt.returnedModel,
     choices:[{finish_reason:'stop',message:{role:'assistant',content:JSON.stringify({...row.reviewerOutput,reviewId:current.reviewId})}}],
     usage:{prompt_tokens:receipt.usage.input,completion_tokens:receipt.usage.output,total_tokens:receipt.usage.total}}));
   }});
   return client.chat({...request,messages:[request.messages[0],{...request.messages[1],content:JSON.stringify({...current,reviewId:storedId})}]});
  });
  if(observedHash!==receipt.requestHash)throw Error('comparison_request_hash_invalid');
  for(const key of ['predicted','passed','allowed','reason','expectedObjection','actualObjection'] as const)if(replay[key]!==row[key])throw Error('comparison_native_grade_invalid');
  if(row.labelEvidence&&JSON.stringify(row.labelEvidence)!==JSON.stringify(replay.labelEvidence))throw Error('comparison_original_labels_changed');
  labelEvidence.push({id:row.id,...replay.labelEvidence});
 }
 const summary=comparisonSummary(report.rows);if(!summary.completePlan||JSON.stringify(summary)!==JSON.stringify(report.summary))throw Error('comparison_summary_invalid');
 return{summary,budget:report.budget,originalGatePassed:original.summary.passed,newCalls:19,newCostMicrosUSD:known-39464,usage:{input,output},labelEvidence};
}
export function verifyObjectionProtectedScope(){
 const expected=JSON.parse(fs.readFileSync(path.join(objectionEvidenceFolder,'protected-before.json'),'utf8')) as {source:Record<string,string>;predecessors:Record<string,string>};
 const source=execFileSync('git',['ls-files','-z','--cached','--others','--exclude-standard','--','apps/*/src/**','packages/*/src/**'],{cwd:root,encoding:'utf8'}).split('\0').filter(Boolean);
 const predecessors:string[]=[];
 const visit=(directory:string)=>{for(const entry of fs.readdirSync(directory,{withFileTypes:true})){const full=path.join(directory,entry.name);if(full===objectionEvidenceFolder)continue;
  if(entry.isDirectory())visit(full);else if(entry.isFile())predecessors.push(path.relative(root,full).replaceAll('\\','/'));}};
 visit(path.join(root,'.specs/features'));
 if(JSON.stringify(source.sort())!==JSON.stringify(Object.keys(expected.source).sort())||JSON.stringify(predecessors.sort())!==JSON.stringify(Object.keys(expected.predecessors).sort()))throw Error('comparison_protected_file_set_changed');
 for(const group of [expected.source,expected.predecessors])for(const [file,digest] of Object.entries(group))if(bytesHash(fs.readFileSync(path.join(root,file)))!==digest)throw Error('comparison_protected_bytes_changed');
 return{sourceFiles:source.length,predecessors:predecessors.length,checked:source.length+predecessors.length};
}
