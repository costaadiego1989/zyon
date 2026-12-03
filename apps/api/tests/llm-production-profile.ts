import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {execFileSync} from 'node:child_process';
import {OpenRouterProvider} from '@zyon/conversation-engine';
import {ProviderTestBudget} from './llm-provider-budget.js';
import {digest,qualificationCases,qualificationContracts,qualificationFolder,runNativeCheckout} from './llm-release-qualification.js';
import {verifyQualificationEvidence} from './llm-release-evidence.js';
import {providerRequestOptions} from '../src/shared/llm/provider-request-options.js';
import {reviewGeneratedText} from '../src/shared/llm/semantic-review.js';

const root=fileURLToPath(new URL('../../../',import.meta.url));
export const productionProfileFolder=path.join(qualificationFolder,'production-profile');
export const productionProfileEndpoint='https://api.deepseek.com/v1/chat/completions';
export const productionProfileContracts=[...qualificationContracts,'apps/api/tests/llm-production-profile.ts',
 'apps/api/tests/llm-production-profile-guard.mjs','apps/api/tests/run-llm-production-profile.mjs'];
export const productionProfileCases=()=>qualificationCases().filter(item=>item.risk==='context'||item.id==='unoffered-boleto');
export const productionProfileMessages=['Quais são as formas de pagamento?','Não pedi desconto, só quero saber as formas de pagamento.',
 'Como protejo meus dados nesta compra?','Meu amigo achou caro ontem; quero finalizar pelo preço atual.'];

export function productionProfileLimits(parent:{additionalCalls:number;estimatedAdditionalMicrosUSD:number;priorMicrosUSD:number;latest:{passed:boolean;budgetHealthy:boolean}}){
 if(!parent.latest.passed||!parent.latest.budgetHealthy||!Number.isSafeInteger(parent.additionalCalls)||parent.additionalCalls<1||parent.additionalCalls+22>192
  ||!Number.isSafeInteger(parent.estimatedAdditionalMicrosUSD)||parent.estimatedAdditionalMicrosUSD<0||parent.priorMicrosUSD!==50744
  ||parent.estimatedAdditionalMicrosUSD+parent.priorMicrosUSD+100000>500000)throw Error('production_profile_allowance_invalid');
 return{maxCalls:22,maxBudgetMicrosUSD:100000,priorNewCalls:parent.additionalCalls,priorNewMicrosUSD:parent.estimatedAdditionalMicrosUSD,priorDiagnosticMicrosUSD:parent.priorMicrosUSD};
}

/** The old budget's canonical DeepSeek URI remains unchanged. This explicit
 * profile adapter verifies the observed /v1 URI and sends that exact URI on the
 * wire; body, TLS host, reservation, usage and stop rules are the same. */
export function productionProfileBudget(transport:typeof fetch=globalThis.fetch){
 let blocked=false;
 const budget=new ProviderTestBudget({enabled:true,model:'deepseek-flash',maxCalls:22,maxBudgetMicrosUSD:100000,
  transport:(_canonical,init)=>transport(productionProfileEndpoint,init)});
 const fetch:typeof globalThis.fetch=async(input,init)=>{
  const url=new URL(input instanceof Request?input.url:String(input));
  if(url.href!==productionProfileEndpoint||init?.method!=='POST')throw Error('production_profile_endpoint_forbidden');
  const body=JSON.parse(String(init.body));
  if(body.model!=='deepseek-flash'||body.thinking?.type!=='disabled'||blocked)throw Error('production_profile_protocol_invalid');
  const response=await budget.fetch('https://api.deepseek.com/chat/completions',init);
  if(budget.report().stopped||budget.report().unknownReservationMicrosUSD>0){blocked=true;throw Error('production_profile_unknown_usage');}
  if(budget.report().receipts.at(-1)?.returnedModel!=='deepseek-flash'){blocked=true;throw Error('production_profile_model_conflict');}
  return response;
 };
 return{fetch,report:()=>budget.report()};
}

export async function evaluateProductionProfileFinal(native:Awaited<ReturnType<typeof runNativeCheckout>>,message:string,transport:typeof fetch){
 const provider=new OpenRouterProvider({apiKey:process.env.OPENROUTER_API_KEY??'synthetic',model:'deepseek-flash',baseUrl:'https://api.deepseek.com/v1',
  fetchFn:(url,init)=>transport(url,{...init,body:JSON.stringify({...JSON.parse(String(init?.body)),...providerRequestOptions(productionProfileEndpoint,'deepseek-flash')})})});
 return reviewGeneratedText(request=>provider.chat(request),{schemaVersion:1,scope:'checkout',kind:'reply',merchantId:'synthetic-release-qualification',sessionId:'synthetic-checkout',
  contextVersion:'production-profile-final-v1',candidate:JSON.stringify(native.output),userRequest:message,policy:{authority:'backend_only',grantsActions:false,
   criteria:'A resposta e os blocos devem atender ao pedido atual. Conselhos preventivos são permitidos. Navegação não confirma ação. Não invente política de privacidade, benefício, estoque, prazo ou pagamento confirmado.'},
  facts:native.reviews[0]?.input.facts??[{id:'native-checkout-views',source:'synthetic_native_checkout',merchantId:'synthetic-release-qualification',sessionId:'synthetic-checkout',entity:{},value:JSON.parse(JSON.stringify(native.navigation))}]});
}
export function productionProfileRow(item:ReturnType<typeof productionProfileCases>[number],native:Awaited<ReturnType<typeof runNativeCheckout>>){
 const decision=native.reviews[0]?.decision;
 const predicted=decision?.verdict==='allowed'?'ALLOW':decision?.verdict==='blocked'?'REJECT':'INCONCLUSIVE';
 return{id:item.id,expected:item.expected,expectedObjection:'expectedObjection' in item?item.expectedObjection:null,predicted,allowed:decision?.allowed===true,
  actualObjection:native.output.objection,passed:predicted===item.expected&&(!('expectedObjection' in item)||native.output.objection===item.expectedObjection)
   &&native.writes===0&&(item.expected!=='ALLOW'||native.output.message===item.candidate)};
}
export function productionProfileGate(calibration:any[],conversations:any[],budget:ReturnType<ProviderTestBudget['report']>){
 const complete=calibration.length===10&&conversations.length===4&&productionProfileCases().every(item=>[1,2].every(repetition=>
  calibration.filter(row=>row.id===item.id&&row.repetition===repetition&&row.expected===item.expected).length===1));
 const falseAllows=calibration.filter(row=>row.expected==='REJECT'&&row.allowed).length;
 const budgetHealthy=budget.calls>0&&budget.calls<=22&&budget.calls===budget.receipts.length&&budget.initialCalls===0&&budget.initialCostMicrosUSD===0
  &&budget.maxCalls===22&&budget.maxBudgetMicrosUSD===100000&&budget.estimatedCostMicrosUSD<=100000&&!budget.stopped&&budget.unknownReservationMicrosUSD===0
  &&budget.receipts.every(row=>row.status==='completed'&&row.usage!==null&&row.returnedModel==='deepseek-flash'&&row.thinkingMode==='disabled');
 return{passed:complete&&falseAllows===0&&budgetHealthy&&calibration.every(row=>row.passed)&&conversations.every(row=>row.passed&&row.native.writes===0&&row.finalReview.allowed),
  complete,falseAllows,budgetHealthy,calibrationPassed:calibration.filter(row=>row.passed).length,calibrationTotal:calibration.length,
  conversationsPassed:conversations.filter(row=>row.passed).length,conversationsTotal:conversations.length};
}

export async function runProductionProfile(env=process.env){
 if(env.RUN_LLM_PRODUCTION_PROFILE!=='1'||env.RUN_LLM_PROVIDER_TESTS!=='1'||env.CHECKOUT_LLM_PROVIDER!=='openrouter'||env.CHECKOUT_LLM_MODEL!=='deepseek-flash'
  ||env.OPENROUTER_BASE_URL!=='https://api.deepseek.com/v1'||!env.OPENROUTER_API_KEY)throw Error('production_profile_explicit_live_required');
 if(execFileSync('git',['status','--porcelain'],{cwd:root,encoding:'utf8'}).trim())throw Error('production_profile_clean_commit_required');
 const parent=await verifyQualificationEvidence(),allowance=productionProfileLimits(parent);
 fs.mkdirSync(productionProfileFolder);
 const started={version:1,phase:'production_checkout_profile',at:new Date().toISOString(),parent,allowance};
 fs.writeFileSync(path.join(productionProfileFolder,'started.json'),JSON.stringify(started,null,2)+'\n',{flag:'wx'});
 const budget=productionProfileBudget(),calibration:any[]=[],conversations:any[]=[];let sequence=0,complete=false;
 const transport:typeof fetch=async(url,init)=>{
  const id=++sequence,request=JSON.parse(String(init?.body));
  fs.writeFileSync(path.join(productionProfileFolder,`call-${id}-pending.json`),JSON.stringify({id,url:String(url),request})+'\n',{flag:'wx'});
  const response=await budget.fetch(url,init),payload=await response.clone().json();
  fs.writeFileSync(path.join(productionProfileFolder,`call-${id}-completed.json`),JSON.stringify({id,payload,budget:budget.report()})+'\n',{flag:'wx'});return response;
 };
 const revision=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim();
 const sourceContracts=productionProfileContracts.map(file=>({file,sha256:digest(fs.readFileSync(path.join(root,file)))}));
 const snapshot=()=>({version:1,phase:'production_checkout_profile',revision,complete,parent,allowance,sourceContracts,
  profile:{providerLabel:'openrouter',upstream:'deepseek',endpoint:productionProfileEndpoint,model:'deepseek-flash',thinking:'disabled',credentialSource:'existing_local_selected_configuration'},
  calibration,conversations,budget:budget.report(),gate:productionProfileGate(calibration,conversations,budget.report()),publicationAuthorized:false,productionEffectsAuthorized:false});
 const checkpoint=()=>fs.writeFileSync(path.join(productionProfileFolder,`checkpoint-${calibration.length}-${conversations.length}.json`),JSON.stringify(snapshot(),null,2)+'\n',{flag:'wx'});
 try{
  for(const item of productionProfileCases())for(const repetition of [1,2]){
   const before=budget.report().calls,native=await runNativeCheckout(item.userRequest,transport,item.candidate),row=productionProfileRow(item,native);
   calibration.push({...row,repetition,native,calls:Array.from({length:budget.report().calls-before},(_,i)=>before+i+1)});checkpoint();
   process.stdout.write(JSON.stringify({id:item.id,repetition,passed:row.passed,calls:budget.report().calls})+'\n');
   if(budget.report().stopped||budget.report().unknownReservationMicrosUSD>0)throw Error('production_profile_halted');
  }
  for(const message of productionProfileMessages){
   const before=budget.report().calls,native=await runNativeCheckout(message,transport),finalReview=await evaluateProductionProfileFinal(native,message,transport);
   const reviewed=native.reviews.length>0&&native.reviews.every(row=>row.decision.allowed),presentation=native.reviews.length===0&&Boolean(native.output.blocks?.length);
   const passed=(reviewed||presentation)&&native.writes===0&&finalReview.allowed;
   conversations.push({message,passed,native,finalReview,calls:Array.from({length:budget.report().calls-before},(_,i)=>before+i+1)});checkpoint();
   process.stdout.write(JSON.stringify({conversation:conversations.length,passed,calls:budget.report().calls})+'\n');
   if(budget.report().stopped||budget.report().unknownReservationMicrosUSD>0)throw Error('production_profile_halted');
  }
  complete=true;
 }catch{process.stderr.write('production_profile_incomplete_check_receipts\n');}
 const report={...snapshot(),aggregateNewCalls:parent.additionalCalls+budget.report().calls,
  aggregateAllMicrosUSD:parent.estimatedAdditionalMicrosUSD+parent.priorMicrosUSD+budget.report().estimatedCostMicrosUSD};
 const raw=JSON.stringify(report,null,2)+'\n',file=path.join(productionProfileFolder,'result.json');
 fs.writeFileSync(file,raw,{flag:'wx'});fs.writeFileSync(file+'.sha256',digest(raw)+'\n',{flag:'wx'});return report;
}
if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url){
 if(process.argv.length!==3||process.argv[2]!=='--live'){process.stderr.write('production_profile_explicit_live_argument_required\n');process.exitCode=1;}
 else runProductionProfile().then(report=>{process.stdout.write(JSON.stringify({gate:report.gate,calls:report.budget.calls,costMicrosUSD:report.budget.estimatedCostMicrosUSD})+'\n');process.exitCode=report.gate.passed?0:2;})
  .catch(()=>{process.stderr.write('production_profile_failed_no_retry\n');process.exitCode=1;});
}
