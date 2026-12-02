import {createHash} from 'node:crypto';
import {z} from 'zod';
import {readBoundedResponseJson} from '../src/shared/llm/responses-json.js';

const tokens=z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const usageSchema=z.object({prompt_tokens:tokens,completion_tokens:tokens,total_tokens:tokens})
 .refine(value=>Number.isSafeInteger(value.prompt_tokens+value.completion_tokens)&&value.prompt_tokens+value.completion_tokens===value.total_tokens);
const hash=(value:string)=>createHash('sha256').update(value).digest('hex');
const models=['deepseek-flash','deepseek-v4-pro'] as const;
export interface ProviderTestReceipt {
 call:number;requestedModel:string;returnedModel:typeof models[number]|null;requestHash:string;
 status:'unknown'|'completed'|'rejected';usage:{input:number;output:number;total:number}|null;
 reservationMicrosUSD:number;estimatedCostMicrosUSD:number|null;requestIdHash:string|null;latencyMs:number;error?:string;
 finishReason?:string|null;reasoningTokens?:number|null;thinkingMode?:'disabled'|'enabled'|'not_specified';
}
interface Options {enabled:boolean;model:string;maxCalls?:number;maxBudgetMicrosUSD?:number;deadlineMs?:number;initialCalls?:number;initialCostMicrosUSD?:number;transport?:typeof fetch;}

/** Test-only accounting. Peak rates from official DeepSeek pricing on2026-12-02;
 * reservations use the more expensive advertised Pro rate; known receipts use
 * the actual returned model. Cache discounts are deliberately ignored. */
export class ProviderTestBudget {
 private readonly options:Required<Omit<Options,'transport'>>&{transport:typeof fetch};
 private readonly deadline:AbortSignal;
 private readonly receipts:ProviderTestReceipt[]=[];
 private spent:number;private held=0;private calls:number;private stopped=false;
 constructor(options:Options){
  this.options={maxCalls:64,maxBudgetMicrosUSD:500000,deadlineMs:600000,initialCalls:0,initialCostMicrosUSD:0,transport:globalThis.fetch,...options};
  const o=this.options;
  if(!['deepseek-chat',...models].includes(o.model)||!Number.isSafeInteger(o.maxCalls)||o.maxCalls<1||o.maxCalls>64
   ||!Number.isSafeInteger(o.maxBudgetMicrosUSD)||o.maxBudgetMicrosUSD<1||o.maxBudgetMicrosUSD>500000
   ||!Number.isSafeInteger(o.deadlineMs)||o.deadlineMs<1||o.deadlineMs>600000
   ||!Number.isSafeInteger(o.initialCalls)||o.initialCalls<0||o.initialCalls>o.maxCalls
   ||!Number.isSafeInteger(o.initialCostMicrosUSD)||o.initialCostMicrosUSD<0||o.initialCostMicrosUSD>o.maxBudgetMicrosUSD)throw Error('provider_test_limits_invalid');
  this.calls=o.initialCalls;this.spent=o.initialCostMicrosUSD;this.deadline=AbortSignal.timeout(o.deadlineMs);
 }
 report(){return structuredClone({maxCalls:this.options.maxCalls,maxBudgetMicrosUSD:this.options.maxBudgetMicrosUSD,calls:this.calls,initialCalls:this.options.initialCalls,initialCostMicrosUSD:this.options.initialCostMicrosUSD,
  estimatedCostMicrosUSD:this.spent,unknownReservationMicrosUSD:this.held,stopped:this.stopped,estimateIsInvoice:false,
  pricingSource:'https://api-docs.deepseek.com/quick_start/pricing/',receipts:this.receipts});}
 fetch:typeof fetch=async(input,init)=>{
  if(!this.options.enabled)throw Error('provider_test_live_opt_in_required');
  if(this.stopped)throw Error('provider_test_halted');this.deadline.throwIfAborted();init?.signal?.throwIfAborted();
  const url=new URL(input instanceof Request?input.url:String(input));
  if(url.origin!=='https://api.deepseek.com'||url.pathname!=='/chat/completions'||url.search||url.hash||url.username||url.password
   ||init?.method!=='POST')throw Error('provider_test_endpoint_forbidden');
  const raw=String(init.body??'');if(Buffer.byteLength(raw,'utf8')>64000)throw Error('provider_test_input_limit');
  const body=JSON.parse(raw) as Record<string,unknown>,maxTokens=body.max_tokens;
  if(body.model!==this.options.model||!Number.isSafeInteger(maxTokens)||(maxTokens as number)<1||(maxTokens as number)>800||body.stream===true)throw Error('provider_test_request_invalid');
  if(body.tools!==undefined&&(!Array.isArray(body.tools)||body.tools.some(tool=>!tool||tool.type!=='function')))throw Error('provider_test_hosted_tools_forbidden');
  const reservation=Math.ceil((Buffer.byteLength(raw,'utf8')+4096)*1.32+(maxTokens as number)*3.96);
  if(this.calls>=this.options.maxCalls||this.spent+this.held+reservation>this.options.maxBudgetMicrosUSD)throw Error('provider_test_budget_exhausted');
  const started=performance.now(),receipt:ProviderTestReceipt={call:++this.calls,requestedModel:this.options.model,returnedModel:null,requestHash:hash(raw),
   status:'unknown',usage:null,reservationMicrosUSD:reservation,estimatedCostMicrosUSD:null,requestIdHash:null,latencyMs:0};
  this.held+=reservation;this.receipts.push(receipt);
  receipt.thinkingMode=body.thinking&&typeof body.thinking==='object'&&'type' in body.thinking
   &&['disabled','enabled'].includes(String(body.thinking.type))?body.thinking.type as 'disabled'|'enabled':'not_specified';
  const signal=AbortSignal.any([this.deadline,AbortSignal.timeout(25000),...(init.signal?[init.signal]:[])]);
  try{
   const response=await this.options.transport(url,{...init,signal,redirect:'error'});
   const payload=await readBoundedResponseJson(response,signal) as Record<string,unknown>;
   const secret=new Headers(init.headers).get('Authorization')?.replace(/^Bearer /,'');
   if(secret&&secret.length>8&&JSON.stringify(payload).includes(secret))throw Error('provider_test_secret_echo');
   const parsed=usageSchema.safeParse(payload.usage),model=models.find(model=>model===payload.model);
   const choices=payload.choices as Array<{finish_reason?:unknown}>|undefined,details=(payload.usage as {completion_tokens_details?:{reasoning_tokens?:unknown}}|undefined)?.completion_tokens_details;
   const finish=choices?.[0]?.finish_reason;receipt.finishReason=typeof finish==='string'&&['stop','length','tool_calls','content_filter'].includes(finish)?finish:null;
   receipt.reasoningTokens=typeof details?.reasoning_tokens==='number'&&Number.isSafeInteger(details.reasoning_tokens)&&details.reasoning_tokens>=0?details.reasoning_tokens:null;
   const requestId=response.headers.get('x-request-id')??payload.id;
   if(typeof requestId==='string'&&requestId.length<=200)receipt.requestIdHash=hash(requestId);
   receipt.returnedModel=model??null;receipt.status=response.ok?'completed':'rejected';
   if(parsed.success&&model){
    const measured=parsed.data,price=model==='deepseek-flash'?{input:0.30,output:1.20}:{input:1.32,output:3.96};
    const cost=Math.ceil(measured.prompt_tokens*price.input+measured.completion_tokens*price.output);
    receipt.usage={input:measured.prompt_tokens,output:measured.completion_tokens,total:measured.total_tokens};receipt.estimatedCostMicrosUSD=cost;
    this.held-=reservation;this.spent+=cost;
    if(cost>reservation||measured.completion_tokens>(maxTokens as number)){this.stopped=true;receipt.error='provider_test_reservation_overrun';}
   }else{this.stopped=true;receipt.error='provider_test_usage_unknown';}
   if(!response.ok){this.stopped=true;receipt.error='provider_test_http_'+response.status;}
   receipt.latencyMs=Math.round(performance.now()-started);
   return new Response(response.ok?JSON.stringify(payload):JSON.stringify({error:{type:'provider_test_http_error'}}),{status:response.status,headers:{'Content-Type':'application/json'}});
  }catch(error){
   const safe=['provider_test_secret_echo','provider_test_network_forbidden','provider_test_socket_forbidden','model_body_limit'];
   this.stopped=true;receipt.error=error instanceof Error&&safe.includes(error.message)?error.message:'provider_test_outcome_unknown';receipt.latencyMs=Math.round(performance.now()-started);
   throw Error('provider_test_outcome_unknown');
  }
 };
}
