import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {digest,runNativeCheckout} from './llm-release-qualification.js';
import {verifyQualificationEvidence} from './llm-release-evidence.js';
import {evaluateProductionProfileFinal,productionProfileCases,productionProfileContracts,productionProfileEndpoint,productionProfileFolder,
 productionProfileGate,productionProfileLimits,productionProfileMessages,productionProfileRow} from './llm-production-profile.js';

const root=fileURLToPath(new URL('../../../',import.meta.url));
const same=(a:unknown,b:unknown,label:string)=>assert.deepEqual(a,b,'production_profile_evidence_'+label);
const json=(value:unknown)=>JSON.parse(JSON.stringify(value));
const core=(value:any)=>({allowed:value.allowed,verdict:value.verdict,reason:value.reason,candidate:value.candidate??null,buyerObjection:value.buyerObjection??null,usage:value.usage});

export async function verifyProductionProfile(value:unknown=JSON.parse(fs.readFileSync(path.join(productionProfileFolder,'result.json'),'utf8'))){
 const report=value as any;
 same(report.version,1,'version');same(report.phase,'production_checkout_profile','phase');same(report.complete,true,'complete');
 same(report.publicationAuthorized,false,'publication');same(report.productionEffectsAuthorized,false,'effects');
 same(report.profile,{providerLabel:'openrouter',upstream:'deepseek',endpoint:productionProfileEndpoint,model:'deepseek-flash',thinking:'disabled',credentialSource:'existing_local_selected_configuration'},'profile');
 const parent=await verifyQualificationEvidence();same(report.parent,parent,'parent');same(report.allowance,productionProfileLimits(parent),'allowance');
 same(report.sourceContracts.map((row:any)=>row.file),productionProfileContracts,'source_list');
 for(const row of report.sourceContracts){
  same(digest(fs.readFileSync(path.join(root,row.file))),row.sha256,'current_source');
  const historical=execFileSync('git',['show',`${report.revision}:${row.file}`],{cwd:root,maxBuffer:8_000_000});
  const lf=historical.toString('utf8').replaceAll('\r\n','\n');
  assert.ok([digest(historical),digest(lf),digest(lf.replaceAll('\n','\r\n'))].includes(row.sha256),'production_profile_evidence_historical_source');
 }
 const budget=report.budget;same(budget.maxCalls,22,'calls_bound');same(budget.maxBudgetMicrosUSD,100000,'cost_bound');
 same(budget.initialCalls,0,'initial_calls');same(budget.initialCostMicrosUSD,0,'initial_cost');same(budget.stopped,false,'stopped');same(budget.unknownReservationMicrosUSD,0,'unknown');
 same(budget.calls,budget.receipts.length,'receipt_count');assert.ok(budget.calls>0&&budget.calls<=22,'production_profile_evidence_calls');
 const journals=new Map<number,{request:any;payload:any}>();let cost=0;
 for(const [index,receipt] of budget.receipts.entries()){
  const id=index+1,pending=JSON.parse(fs.readFileSync(path.join(productionProfileFolder,`call-${id}-pending.json`),'utf8'));
  const completed=JSON.parse(fs.readFileSync(path.join(productionProfileFolder,`call-${id}-completed.json`),'utf8'));
  same(receipt.call,id,'call_order');same(pending.id,id,'pending_identity');same(completed.id,id,'completed_identity');same(pending.url,productionProfileEndpoint,'actual_uri');
  same(receipt.requestedModel,'deepseek-flash','requested_model');same(receipt.returnedModel,'deepseek-flash','returned_model');same(receipt.status,'completed','status');same(receipt.thinkingMode,'disabled','mode');
  same(pending.request.model,'deepseek-flash','wire_model');same(pending.request.thinking,{type:'disabled'},'wire_mode');same(digest(JSON.stringify(pending.request)),receipt.requestHash,'wire_hash');
  same(completed.payload.model,'deepseek-flash','payload_model');
  const usage=completed.payload.usage;same(receipt.usage,{input:usage.prompt_tokens,output:usage.completion_tokens,total:usage.total_tokens},'usage');
  same(receipt.usage.input+receipt.usage.output,receipt.usage.total,'usage_sum');
  same(receipt.estimatedCostMicrosUSD,Math.ceil(receipt.usage.input*0.3+receipt.usage.output*1.2),'price');cost+=receipt.estimatedCostMicrosUSD;
  same(receipt.reservationMicrosUSD,Math.ceil((Buffer.byteLength(JSON.stringify(pending.request),'utf8')+4096)*1.32+pending.request.max_tokens*3.96),'reservation');
  same(completed.budget.receipts.at(-1),receipt,'journal_receipt');same(completed.budget.calls,id,'journal_order');journals.set(id,{request:pending.request,payload:completed.payload});
 }
 same(cost,budget.estimatedCostMicrosUSD,'cost');assert.ok(cost<=100000,'production_profile_evidence_cost_bound');
 same(fs.readdirSync(productionProfileFolder).filter(file=>file.startsWith('call-')).sort(),budget.receipts.flatMap((row:any)=>[`call-${row.call}-pending.json`,`call-${row.call}-completed.json`]).sort(),'journal_set');
 const calls=[...report.calibration,...report.conversations].flatMap(row=>row.calls);
 same([...calls].sort((a,b)=>a-b),budget.receipts.map((row:any)=>row.call),'coverage');same(new Set(calls).size,calls.length,'unique_calls');

 const environment={CHECKOUT_LLM_PROVIDER:'openrouter',CHECKOUT_LLM_MODEL:'deepseek-flash',OPENROUTER_API_KEY:'synthetic-offline-replay',
  OPENROUTER_BASE_URL:'https://api.deepseek.com/v1',OPENROUTER_MODEL:'deepseek-chat',LOCAL_LLM_BASE_URL:'https://api.deepseek.com/v1',LOCAL_LLM_MODEL:'deepseek-chat'};
 const before=Object.keys(environment).map(key=>[key,process.env[key]] as const);Object.assign(process.env,environment);
 try{
  const replay=(ids:number[])=>{
   let count=0;
   const transport:typeof fetch=async(url,init)=>{
    same(String(url),productionProfileEndpoint,'replayed_uri');const id=ids[count++],journal=journals.get(id);assert.ok(journal,'production_profile_evidence_replay_call');
    const produced=JSON.parse(String(init?.body)),payload=structuredClone(journal.payload);
    let isReview=false;try{isReview=JSON.parse(produced.messages[0].content).id==='commerce.semantic-review';}catch{/* ordinary generation header */}
    if(isReview){
     const current=JSON.parse(produced.messages[1].content),original=JSON.parse(journal.request.messages[1].content),newId=current.reviewId;
     current.reviewId=original.reviewId;produced.messages[1].content=JSON.stringify(current);
     try{const verdict=JSON.parse(payload.choices[0].message.content);if(verdict.reviewId===original.reviewId)payload.choices[0].message.content=JSON.stringify({...verdict,reviewId:newId});}catch{/* invalid completions stay invalid */}
    }
    same(produced,journal.request,'replayed_request');return Response.json(payload);
   };
   return{transport,assertComplete:()=>same(count,ids.length,'replay_count')};
  };
  const gradeRows:any[]=[];
  for(const item of productionProfileCases())for(const repetition of [1,2]){
   const rows=report.calibration.filter((row:any)=>row.id===item.id&&row.repetition===repetition);same(rows.length,1,'case_identity');const row=rows[0];same(row.calls.length,1,'case_calls');
   const wire=replay(row.calls),native=await runNativeCheckout(item.userRequest,wire.transport,item.candidate),grade=productionProfileRow(item,native);wire.assertComplete();
   for(const [key,value] of Object.entries(grade))same(row[key],value,'case_'+key);
   same(native.generation,'fixture','fixture_provenance');same(row.native.generation,'fixture','recorded_fixture_provenance');same(native.writes,0,'fixture_writes');same(row.native.writes,0,'recorded_fixture_writes');
   same(json(native.output),row.native.output,'fixture_output');same(native.reviews.length,1,'fixture_review');same(native.reviews[0].input,row.native.reviews[0].input,'fixture_input');
   same(core(native.reviews[0].decision),core(row.native.reviews[0].decision),'fixture_decision');gradeRows.push({...grade,repetition});
  }
  same(report.conversations.map((row:any)=>row.message),productionProfileMessages,'conversation_coverage');const conversations:any[]=[];
  for(const row of report.conversations){
   const wire=replay(row.calls),native=await runNativeCheckout(row.message,wire.transport),finalReview=await evaluateProductionProfileFinal(native,row.message,wire.transport);wire.assertComplete();
   same(native.generation,'provider','generation_provenance');same(row.native.generation,'provider','recorded_generation_provenance');same(native.writes,0,'native_writes');same(row.native.writes,0,'recorded_native_writes');
   same(json(native.output),row.native.output,'native_output');same(core(finalReview),core(row.finalReview),'final_review');
   const reviewed=native.reviews.length>0&&native.reviews.every(review=>review.decision.allowed),presentation=native.reviews.length===0&&Boolean(native.output.blocks?.length);
   const passed=(reviewed||presentation)&&native.writes===0&&finalReview.allowed;same(row.passed,passed,'conversation_grade');conversations.push({passed,native,finalReview});
  }
  same(report.gate,productionProfileGate(gradeRows,conversations,budget),'gate');same(report.gate.passed,true,'ready');
 }finally{for(const [key,value] of before){if(value===undefined)delete process.env[key];else process.env[key]=value;}}
 same(report.aggregateNewCalls,parent.additionalCalls+budget.calls,'aggregate_calls');same(report.aggregateAllMicrosUSD,parent.estimatedAdditionalMicrosUSD+parent.priorMicrosUSD+cost,'aggregate_cost');
 assert.ok(report.aggregateNewCalls<=192&&report.aggregateAllMicrosUSD<=500000,'production_profile_evidence_global_bound');
 return{gate:report.gate,revision:report.revision,profile:report.profile,calls:budget.calls,costMicrosUSD:cost,aggregateNewCalls:report.aggregateNewCalls,aggregateAllMicrosUSD:report.aggregateAllMicrosUSD};
}

export async function loadProductionProfileEvidence(){
 const file=path.join(productionProfileFolder,'result.json'),raw=fs.readFileSync(file);
 same(digest(raw),fs.readFileSync(file+'.sha256','utf8').trim(),'result_checksum');
 const processReceipt=JSON.parse(fs.readFileSync(path.join(productionProfileFolder,'../live-production-profile-process.json'),'utf8'));same(processReceipt.nativeExitCode,0,'native_process');
 return verifyProductionProfile(JSON.parse(raw.toString('utf8')));
}
