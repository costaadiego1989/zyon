import {OpenRouterProvider,type OpenAIChatMessage,type OpenAIChatRequest,type OpenAIChatResult} from './openrouter-provider.js';
import type {StructuredChatRequest} from '../../../support/domain/ports/chat-completion.port.js';

export type LocalLLMChatMessage=OpenAIChatMessage;
export type LocalLLMChatRequest=OpenAIChatRequest;
export type LocalLLMChatResult=OpenAIChatResult;
export interface LocalLLMProviderOptions {baseUrl?:string;model?:string;fetchFn?:typeof fetch;timeout?:number;}

export class LocalLLMProvider {
 readonly baseUrl:string;readonly model:string;
 private readonly provider:OpenRouterProvider;private readonly fetchFn:typeof fetch;private readonly timeoutMs:number;
 constructor(opts:LocalLLMProviderOptions={}){
  this.baseUrl=(opts.baseUrl??'http://localhost:11434/v1').replace(/\/+$/,'');this.model=opts.model??'mistral';
  this.fetchFn=opts.fetchFn??globalThis.fetch;this.timeoutMs=opts.timeout??5000;
  this.provider=new OpenRouterProvider({apiKey:'local',baseUrl:this.baseUrl,model:this.model,fetchFn:this.fetchFn,timeout:this.timeoutMs});
 }
 getBaseUrl(){return this.baseUrl;}getModel(){return this.model;}
 async isAvailable():Promise<boolean>{try{return(await this.fetchFn(`${this.baseUrl}/models`,{signal:AbortSignal.timeout(this.timeoutMs)})).ok;}catch{return false;}}
 completeStructured(request:StructuredChatRequest){return this.provider.completeStructured(request);}
 async chat(request:LocalLLMChatRequest):Promise<LocalLLMChatResult|null>{try{return await this.provider.chat(request);}catch{return null;}}
}
