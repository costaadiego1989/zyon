import {OpenRouterProvider as SharedProvider} from '@zyon/conversation-engine';
import {meteredAiFetch} from '../../../../shared/ai-metering.js';
import type {StructuredChatRequest,StructuredChatResult} from '../../../support/domain/ports/chat-completion.port.js';

export interface OpenAIChatMessage {role:'system'|'user'|'assistant';content:string;}
export interface OpenAIChatRequest {messages:OpenAIChatMessage[];temperature?:number;max_tokens?:number;stop?:string[];}
export interface OpenAIChatResult {content:string;usage:{prompt_tokens:number;completion_tokens:number;total_tokens:number};}
export interface OpenRouterProviderOptions {apiKey:string;baseUrl?:string;model?:string;fetchFn?:typeof fetch;timeout?:number;}

/** Compatibility transport. Content remains untrusted until its consumer reviews it. */
export class OpenRouterProvider {
 readonly apiKey:string;readonly baseUrl:string;readonly model:string;
 private readonly fetchFn:typeof fetch;private readonly timeoutMs:number;
 constructor(opts:OpenRouterProviderOptions){
  this.apiKey=opts.apiKey||'';this.baseUrl=(opts.baseUrl??'https://api.openai.com/v1').replace(/\/+$/,'');
  this.model=opts.model??'gpt-4o-mini';this.fetchFn=opts.fetchFn??globalThis.fetch;this.timeoutMs=opts.timeout??30000;
 }
 getBaseUrl(){return this.baseUrl;}getModel(){return this.model;}isAvailable(){return this.apiKey.length>0;}
 async completeStructured(request:StructuredChatRequest):Promise<StructuredChatResult|null>{
  if(!this.isAvailable())return null;
  const timeout=AbortSignal.timeout(this.timeoutMs),signal=request.signal?AbortSignal.any([request.signal,timeout]):timeout;
  try{return await new SharedProvider({apiKey:this.apiKey,baseUrl:this.baseUrl,model:this.model,
   fetchFn:meteredAiFetch(request.purpose==='semantic_review'?'semantic_review':'storefront_gateway',this.fetchFn)})
   .chat({...request,signal});}catch{return null;}
 }
 async chat(request:OpenAIChatRequest):Promise<OpenAIChatResult>{
  const result=await this.completeStructured({messages:request.messages,responseFormat:{type:'json_object'},maxTokens:request.max_tokens??500,temperature:request.temperature??0.3});
  if(!result||result.finishReason!=='stop'||result.refusal||result.outputError||result.toolCalls?.length||result.usageKnown!==true||!result.content.trim())throw new Error('legacy_completion_invalid');
  return{content:result.content,usage:{prompt_tokens:result.usage.promptTokens,completion_tokens:result.usage.completionTokens,total_tokens:result.usage.totalTokens}};
 }
}
