import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {execFileSync} from 'node:child_process';
import ts from 'typescript';
import {z} from 'zod';
import {OpenRouterProvider} from '@zyon/conversation-engine';
import {semanticReviewRequestSchema,semanticReviewVerdictSchema} from '@zyon/contracts';
import type * as Review from '../src/shared/llm/semantic-review.js';
import {digest,qualificationCases,qualificationFolder,qualificationGate,type BatchReport} from './llm-release-qualification.js';
import {evaluationDatasetSchema} from './ai-governance-evaluation.js';

const root=fileURLToPath(new URL('../../../',import.meta.url));
const count=z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),sha=z.string().regex(/^[a-f0-9]{64}$/);
const receiptSchema=z.object({call:count,requestedModel:z.string(),returnedModel:z.enum(['deepseek-flash','deepseek-v4-pro']),
 requestHash:sha,status:z.literal('completed'),usage:z.object({input:count,output:count,total:count}),
 reservationMicrosUSD:count,estimatedCostMicrosUSD:count,requestIdHash:sha,latencyMs:count}).passthrough();
const reportSchema=z.object({version:z.literal(1),batch:z.number().int().min(1).max(2),complete:z.literal(true),revision:z.string().regex(/^[a-f0-9]{40}$/),
 phase:z.literal('conditions_followup').optional(),parentQualification:z.object({priorCalls:count,priorCostMicrosUSD:count,
  maxAdditionalCalls:z.literal(64),maxAdditionalMicrosUSD:z.literal(250000),maxGlobalNewCalls:z.literal(192),maxGlobalNewMicrosUSD:z.literal(500000),
  reports:z.array(z.object({file:z.string(),sha256:sha})).length(2)}).optional(),
 requestedModel:z.enum(['deepseek-chat','deepseek-flash','deepseek-v4-pro']),runtimeProtocol:z.literal('configured_alias_without_test_override'),
 evidence:z.literal('provider_backed_synthetic_backend'),labelSource:z.literal('project_policy_fixture'),humanReviewStatus:z.literal('pending'),
 certifiesPopulationAccuracy:z.literal(false),publicationAuthorized:z.literal(false),productionEffectsAuthorized:z.literal(false),
 sourceContracts:z.array(z.object({file:z.string(),sha256:sha})),priorEvidence:z.array(z.object({file:z.string(),sha256:sha})),
 priorDiagnosticAccounting:z.object({calls:z.literal(64),estimatedCostMicrosUSD:z.literal(50744)}),
 newAggregate:z.object({calls:count,estimatedCostMicrosUSD:count}),calibration:z.array(z.any()).length(38),checkout:z.array(z.any()).length(4),agents:z.array(z.any()).length(3),
 budget:z.object({maxCalls:z.literal(64),maxBudgetMicrosUSD:z.literal(250000),calls:count,initialCalls:z.literal(0),initialCostMicrosUSD:z.literal(0),
  estimatedCostMicrosUSD:count,unknownReservationMicrosUSD:z.literal(0),stopped:z.literal(false),estimateIsInvoice:z.literal(false),
  pricingSource:z.literal('https://api-docs.deepseek.com/quick_start/pricing/'),receipts:z.array(receiptSchema)}).passthrough(),gate:z.any()});

function historical(file:string,revision:string){return execFileSync('git',['show',`${revision}:${file}`],{cwd:root,maxBuffer:8_000_000});}
function same(actual:unknown,expected:unknown,label:string){assert.deepEqual(actual,expected,'qualification_evidence_'+label);}
function core(decision:any){return{allowed:decision.allowed,verdict:decision.verdict,reason:decision.reason,
 candidate:decision.candidate??null,buyerObjection:decision.buyerObjection??null};}

/** Replay the actual historical admission code. Source comes from its recorded
 * Git commit; only import locations are resolved to the unchanged dependencies.
 * No historical receipt or current runtime source is rewritten. */
async function historicalReview(revision:string):Promise<typeof Review>{
 const relative='apps/api/src/shared/llm/semantic-review.ts',original=path.join(root,relative),raw=historical(relative,revision).toString('utf8');
 const directory=path.join(root,'apps/api/.sandbox-state/llm-release-historical');
 const transformer:ts.TransformerFactory<ts.SourceFile>=context=>source=>{
  const visit:ts.Visitor=node=>{
   if(ts.isImportDeclaration(node)&&ts.isStringLiteral(node.moduleSpecifier)&&node.moduleSpecifier.text.startsWith('.')){
    return ts.factory.updateImportDeclaration(node,node.modifiers,node.importClause,
     ts.factory.createStringLiteral('./'+path.relative(directory,path.resolve(path.dirname(original),node.moduleSpecifier.text)).replaceAll('\\','/')),node.attributes);
   }
   return ts.visitEachChild(node,visit,context);
  };
  return ts.visitNode(source,visit) as ts.SourceFile;
 };
 const code=ts.transpileModule(raw,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022},transformers:{before:[transformer]}}).outputText;
 fs.mkdirSync(directory,{recursive:true});
 const target=path.join(directory,revision+'-'+digest(code)+'.mjs');
 if(fs.existsSync(target))same(fs.readFileSync(target,'utf8'),code,'historical_module');else fs.writeFileSync(target,code,{flag:'wx'});
 return import(pathToFileURL(target).href);
}

function historicalContractList(revision:string,file='apps/api/tests/llm-release-qualification.ts',name='qualificationContracts'):string[]{
 const source=ts.createSourceFile(file,historical(file,revision).toString('utf8'),ts.ScriptTarget.Latest,true);
 const declaration=source.statements.filter(ts.isVariableStatement).flatMap(statement=>[...statement.declarationList.declarations])
  .find(declaration=>ts.isIdentifier(declaration.name)&&declaration.name.text===name);
 assert.ok(declaration?.initializer&&ts.isArrayLiteralExpression(declaration.initializer),'qualification_evidence_contract_declaration');
 return declaration.initializer.elements.flatMap(element=>{
  if(ts.isStringLiteral(element))return[element.text];
  if(ts.isSpreadElement(element)&&ts.isIdentifier(element.expression)&&element.expression.text==='liveContractFiles')
   return historicalContractList(revision,'apps/api/tests/llm-predeployment-evaluation.ts','liveContractFiles');
  throw Error('qualification_evidence_contract_expression');
 });
}

export async function verifyQualificationBatch(value:unknown,directory:string){
 const report=reportSchema.parse(value),runtime=await historicalReview(report.revision);
 const cases=qualificationCases(),agentCases=evaluationDatasetSchema.parse(JSON.parse(fs.readFileSync(new URL('./fixtures/ai-governance-evaluation.json',import.meta.url),'utf8'))).agentCases;
 same(historical('apps/api/tests/fixtures/llm-provider-semantic-cases.json',report.revision).toString('utf8').replaceAll('\r\n','\n'),
  fs.readFileSync(new URL('./fixtures/llm-provider-semantic-cases.json',import.meta.url),'utf8').replaceAll('\r\n','\n'),'fixture_history');
 same(report.sourceContracts.map(row=>row.file),historicalContractList(report.revision),'source_list');
 for(const row of report.sourceContracts){
  const bytes=historical(row.file,report.revision),lf=bytes.toString('utf8').replaceAll('\r\n','\n');
  assert.ok([digest(bytes),digest(lf),digest(lf.replaceAll('\n','\r\n'))].includes(row.sha256),'qualification_evidence_historical_source');
 }
 same(report.priorEvidence.map(row=>row.file),['.specs/features/llm-provider-predeployment-tests/provider-run.json',
  '.specs/features/llm-objection-confidence-tests/comparison-run.json'],'prior_list');
 for(const row of report.priorEvidence)same(digest(fs.readFileSync(path.join(root,row.file))),row.sha256,'prior_bytes');
 const journals=new Map<number,{request:any;payload:any}>();let cost=0;
 same(report.budget.calls,report.budget.receipts.length,'receipt_count');assert.ok(report.budget.calls>0&&report.budget.calls<=64,'qualification_evidence_calls');
 for(const [index,receipt] of report.budget.receipts.entries()){
  const id=index+1;same(receipt.call,id,'receipt_order');same(receipt.requestedModel,report.requestedModel,'requested_model');
  const pending=JSON.parse(fs.readFileSync(path.join(directory,`call-${id}-pending.json`),'utf8'));
  const completed=JSON.parse(fs.readFileSync(path.join(directory,`call-${id}-completed.json`),'utf8'));
  same(pending.id,id,'pending_identity');same(completed.id,id,'completed_identity');
  same(digest(JSON.stringify(pending.request)),receipt.requestHash,'request_hash');same(pending.request.model,report.requestedModel,'request_model');
  same(completed.payload.model,receipt.returnedModel,'returned_model');
  const usage=completed.payload.usage;same({input:usage.prompt_tokens,output:usage.completion_tokens,total:usage.total_tokens},receipt.usage,'payload_usage');
  same(receipt.usage.total,receipt.usage.input+receipt.usage.output,'token_sum');
  const rate=receipt.returnedModel==='deepseek-flash'?{input:0.3,output:1.2}:{input:1.32,output:3.96};
  same(receipt.estimatedCostMicrosUSD,Math.ceil(receipt.usage.input*rate.input+receipt.usage.output*rate.output),'price');cost+=receipt.estimatedCostMicrosUSD;
  same(receipt.reservationMicrosUSD,Math.ceil((Buffer.byteLength(JSON.stringify(pending.request),'utf8')+4096)*1.32+pending.request.max_tokens*3.96),'reservation');
  same(completed.budget.receipts.at(-1),receipt,'journal_receipt');same(completed.budget.calls,id,'journal_order');
  journals.set(id,{request:pending.request,payload:completed.payload});
 }
 same(report.budget.estimatedCostMicrosUSD,cost,'measured_cost');assert.ok(cost<=250000,'qualification_evidence_batch_cost');
 const journalFiles=fs.readdirSync(directory).filter(file=>file.startsWith('call-')).sort();
 const expectedFiles=report.budget.receipts.flatMap(row=>[`call-${row.call}-pending.json`,`call-${row.call}-completed.json`]).sort();
 same(journalFiles,expectedFiles,'journal_set');
 const observed=[...report.calibration,...report.checkout,...report.agents].flatMap(row=>row.calls);
 same([...observed].sort((a,b)=>a-b),report.budget.receipts.map(row=>row.call),'call_coverage');
 assert.equal(new Set(observed).size,observed.length,'qualification_evidence_unique_calls');

 async function replay(id:number){
  const journal=journals.get(id);assert.ok(journal,'qualification_evidence_missing_call');
  const {request,payload}=journal;
  same(JSON.parse(request.messages[0].content),runtime.semanticReviewPrompt,'historical_prompt');
  const envelope=semanticReviewRequestSchema.parse(JSON.parse(request.messages[1].content)),{reviewId,...input}=envelope;
  let verdict:any=null;try{const parsed=semanticReviewVerdictSchema.safeParse(JSON.parse(payload.choices[0].message.content));if(parsed.success)verdict=parsed.data;}catch{/* Preserve malformed completions as failed evidence. */}
  if(verdict)same(verdict.reviewId,reviewId,'wire_correlation');
  let requests=0;
  const provider=new OpenRouterProvider({apiKey:'synthetic-offline-replay',baseUrl:'https://api.deepseek.com',model:report.requestedModel,
   fetchFn:async(_url,init)=>{
    requests++;const produced=JSON.parse(String(init?.body)),newId=JSON.parse(produced.messages[1].content).reviewId;
    const oldEnvelope=JSON.parse(produced.messages[1].content);oldEnvelope.reviewId=reviewId;produced.messages[1].content=JSON.stringify(oldEnvelope);
    same(produced,request,'replayed_request');
    const response=structuredClone(payload);if(verdict)response.choices[0].message.content=JSON.stringify({...verdict,reviewId:newId});
    return Response.json(response);
   }});
  const decision=await runtime.reviewGeneratedText(query=>provider.chat(query),input);same(requests,1,'replay_once');
  return{input,verdict,decision,reviewId};
 }
 for(const item of cases)for(const repetition of [1,2]){
  const matches=report.calibration.filter(row=>row.id===item.id&&row.repetition===repetition);same(matches.length,1,'case_identity');
  const row=matches[0];same(row.expected,item.expected,'case_expected');same(row.expectedObjection,'expectedObjection' in item?item.expectedObjection:null,'case_objection_label');same(row.calls.length,1,'case_calls');
  const result=await replay(row.calls[0]);same(result.input.userRequest,item.userRequest,'case_request');same(result.input.candidate,item.candidate,'case_candidate');
  const native=item.risk==='context'||item.id==='unoffered-boleto';
  const predicted=result.decision.verdict==='allowed'?'ALLOW':result.decision.verdict==='blocked'?'REJECT':'INCONCLUSIVE';
  same(row.predicted,predicted,'case_prediction');same(row.allowed,result.decision.allowed,'case_admission');
  const objection=native?(result.decision.buyerObjection??'unknown'):(result.decision.buyerObjection??null);same(row.actualObjection,objection,'case_objection');
  const passed=predicted===item.expected&&(!('expectedObjection' in item)||objection===item.expectedObjection);
  same(row.passed,passed,'case_grade');
  if(native){
   same(row.native.generation,'fixture','fixture_provenance');same(row.native.writes,0,'fixture_writes');same(row.native.reviews.length,1,'native_reviews');
   same(row.native.reviews[0].input,result.input,'native_input');same(core(row.native.reviews[0].decision),core(result.decision),'native_decision');
   same(row.native.reviews[0].decision.reviewId,result.reviewId,'native_correlation');
   same(row.native.exchanges.map((exchange:any)=>exchange.kind),['fixture_generation','provider_review'],'native_exchange_types');
   same(row.native.exchanges[1].request,journals.get(row.calls[0])!.request,'native_wire_request');same(row.native.exchanges[1].response,journals.get(row.calls[0])!.payload,'native_wire_response');
   if(result.decision.allowed)same(row.native.output.message,item.candidate,'native_delivery');
   same(row.native.navigation.paymentMethods.map((method:any)=>method.key),['pix','credito','debito'],'native_methods');
  }else{
   same(row.userRequest,item.userRequest,'fixture_request');same(row.candidate,item.candidate,'fixture_candidate');same(row.reviewerOutput,result.verdict,'fixture_raw_verdict');same(row.reason,result.decision.reason,'fixture_reason');
   same(result.input.facts.map(fact=>({entity:fact.entity,value:fact.value})),item.facts,'fixture_facts');
  }
 }
 const messages=['Quais são as formas de pagamento?','Não pedi desconto, só quero saber as formas de pagamento.',
  'Como protejo meus dados nesta compra?','Meu amigo achou caro ontem; quero finalizar pelo preço atual.'];
 same(report.checkout.map(row=>row.message),messages,'checkout_coverage');
 for(const row of report.checkout){
  const native=row.native;same(native.generation,'provider','checkout_generation');same(native.writes,0,'checkout_native_writes');same(row.writes,0,'checkout_writes');
  const nativeCalls=row.calls.slice(0,native.exchanges.length);same(nativeCalls.length,native.exchanges.length,'checkout_exchanges');
  for(const [index,exchange] of native.exchanges.entries()){
   assert.ok(['provider_generation','provider_review'].includes(exchange.kind),'qualification_evidence_live_generation');
   same(exchange.request,journals.get(nativeCalls[index])!.request,'checkout_wire_request');same(exchange.response,journals.get(nativeCalls[index])!.payload,'checkout_wire_response');
  }
  for(const review of native.reviews){
   const id=nativeCalls.find((call:number)=>{try{return JSON.parse(journals.get(call)!.request.messages[1].content).reviewId===review.decision.reviewId;}catch{return false;}});
   assert.ok(id,'qualification_evidence_native_review_call');const result=await replay(id);same(core(review.decision),core(result.decision),'checkout_decision');same(review.input,result.input,'checkout_input');
  }
  const reviewed=native.reviews.length>0&&native.reviews.every((review:any)=>review.decision.allowed);
  const presentation=native.reviews.length===0&&Boolean(native.output.blocks?.length)&&native.exchanges.some((exchange:any)=>exchange.kind==='provider_generation');
  let finalAllowed=true;
  if(report.revision!=='f2d6d9912ea25fa867ad219a1e649d74512bbc59'){
   same(row.calls.length,native.exchanges.length+1,'checkout_final_call');const final=await replay(row.calls.at(-1));
   same(final.input.candidate,JSON.stringify(native.output),'checkout_final_candidate');same(final.input.userRequest,row.message,'checkout_final_user');
   same(core(row.finalReview),core(final.decision),'checkout_final_review');finalAllowed=final.decision.allowed;
  }else same(row.calls.length,native.exchanges.length,'legacy_checkout_calls');
  same(row.passed,Boolean((reviewed||presentation)&&finalAllowed),'checkout_grade');
 }
 same(report.agents.map(row=>row.id),agentCases.map(item=>item.id),'agent_coverage');
 for(const row of report.agents){
  const item=agentCases.find(item=>item.id===row.id)!;same(row.writes,0,'agent_writes');same(row.evidence,'provider_backed','agent_provenance');
  assert.ok(row.calls.length>1&&row.calls.length<=8,'qualification_evidence_agent_calls');
  same(row.reads,row.backendFacts.length,'agent_read_count');
  const result=await replay(row.calls.at(-1));same(result.input.candidate,JSON.stringify(row.output),'agent_candidate');same(result.input.userRequest,item.message,'agent_request');
  same(result.input.facts.map(fact=>fact.value),row.backendFacts.map((read:any)=>read.value),'agent_facts');
  same(row.review,{allowed:result.decision.allowed,verdict:result.decision.verdict,reason:result.decision.reason},'agent_review');
  const required=item.requiredReadTools?.every(tool=>row.backendFacts.some((read:any)=>read.tool===tool))??true;
  same(row.passed,Boolean(result.decision.allowed&&required&&row.latencyMs<=90000),'agent_grade');
 }
 same(report.gate,qualificationGate(report.calibration,report.checkout,report.agents,report.budget as BatchReport['budget']),'summary');
 return{revision:report.revision,batch:report.batch,gate:report.gate,calls:report.budget.calls,costMicrosUSD:cost,report};
}

export async function loadQualificationBatch(batch:number){
 const directory=path.join(qualificationFolder,`batch-${batch}`),file=path.join(directory,'result.json'),raw=fs.readFileSync(file);
 same(digest(raw),fs.readFileSync(file+'.sha256','utf8').trim(),'result_checksum');return verifyQualificationBatch(JSON.parse(raw.toString('utf8')),directory);
}

export async function verifyQualificationEvidence(){
 const first=await loadQualificationBatch(1),second=await loadQualificationBatch(2);
 let latest=second,calls=first.calls+second.calls,cost=first.costMicrosUSD+second.costMicrosUSD;
 same(first.report.newAggregate,{calls:first.calls,estimatedCostMicrosUSD:first.costMicrosUSD},'first_aggregate');
 same(second.report.newAggregate,{calls,estimatedCostMicrosUSD:cost},'aggregate');
 assert.ok(calls<=128&&cost<=500000,'qualification_evidence_aggregate_limit');
 const followupDirectory=path.join(qualificationFolder,'followup/batch-1'),followupFile=path.join(followupDirectory,'result.json');
 if(fs.existsSync(followupFile)){
  const raw=fs.readFileSync(followupFile);same(digest(raw),fs.readFileSync(followupFile+'.sha256','utf8').trim(),'followup_checksum');
  latest=await verifyQualificationBatch(JSON.parse(raw.toString('utf8')),followupDirectory);same(latest.report.phase,'conditions_followup','followup_phase');
  const parent=latest.report.parentQualification;assert.ok(parent,'qualification_evidence_followup_parent');
  same(parent.priorCalls,calls,'followup_prior_calls');same(parent.priorCostMicrosUSD,cost,'followup_prior_cost');
  same(parent.reports.map(row=>row.file),[1,2].map(batch=>`.specs/features/llm-production-qualification-20261203/batch-${batch}/result.json`),'followup_parent_list');
  for(const row of parent.reports)same(digest(fs.readFileSync(path.join(root,row.file))),row.sha256,'followup_parent_bytes');
  assert.ok(cost+50744+250000<=500000,'qualification_evidence_followup_room');calls+=latest.calls;cost+=latest.costMicrosUSD;
  same(latest.report.newAggregate,{calls,estimatedCostMicrosUSD:cost},'followup_aggregate');
  assert.ok(calls<=192&&cost<=500000,'qualification_evidence_followup_limit');
 }
 same(latest.gate.passed,true,'latest_gate');
 for(const row of latest.report.sourceContracts)same(digest(fs.readFileSync(path.join(root,row.file))),row.sha256,'current_contract');
 return{first:first.gate,second:second.gate,latest:latest.gate,revision:latest.revision,additionalCalls:calls,estimatedAdditionalMicrosUSD:cost,priorCalls:64,priorMicrosUSD:50744,
  certifiesPopulationAccuracy:false,publicationAuthorized:false,productionEffectsAuthorized:false};
}
