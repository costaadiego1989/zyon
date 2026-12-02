import {randomUUID} from 'node:crypto';
import {Injectable} from '@nestjs/common';
import {withAiMetering} from '../../../../shared/ai-metering.js';
import {generateStructuredText,reviewGeneratedText,type StructuredCompletion} from '../../../../shared/llm/semantic-review.js';
import {LocalLLMProvider} from './local-llm-provider.js';
import {OpenRouterProvider} from './openrouter-provider.js';
import {ModelRouter} from './model-router.js';
import {BudgetTrackerService,MerchantPlan} from './budget-tracker.service.js';

export interface AIGatewayMessage {role:'system'|'user'|'assistant';content:string;}
export interface AIGatewayContext {merchantId:string;plan?:MerchantPlan;conversationLength:number;userMessage:string;}
export interface AIGatewayResult {content:string;model:string;provider:'local'|'openai'|'fallback';tokens:{prompt:number;completion:number;total:number};latencyMs:number;costEstimate:number;}

@Injectable()
export class AIGatewayService {
 private readonly router=new ModelRouter();
 constructor(private readonly localLlm:LocalLLMProvider,private readonly openai:OpenRouterProvider,private readonly budgetTracker:BudgetTrackerService){}
 async routeAndCall(messages:AIGatewayMessage[],context:AIGatewayContext):Promise<AIGatewayResult>{
  const started=Date.now(),snapshot=JSON.stringify({messages,context}),current=JSON.parse(snapshot) as {messages:AIGatewayMessage[];context:AIGatewayContext};
  const fallback=():AIGatewayResult=>({content:'Como posso ajudá-lo?',model:'none',provider:'fallback',tokens:{prompt:0,completion:0,total:0},latencyMs:Date.now()-started,costEstimate:0});
  return withAiMetering({merchantId:current.context.merchantId,source:'storefront_gateway'},async()=>{
   try{
    if(!current.context.merchantId?.trim()||current.context.userMessage.length>8000||Buffer.byteLength(snapshot,'utf8')>48000)return fallback();
    const plan=current.context.plan??MerchantPlan.STORE_ONLY;
    if(await this.budgetTracker.isOverBudget(current.context.merchantId,plan))return fallback();
    // Count both generation and review before dispatch. Missing budget storage fails closed.
    const reserved=await this.budgetTracker.increment(current.context.merchantId,2);
    if(!Number.isSafeInteger(reserved)||reserved<1||await this.budgetTracker.isOverBudget(current.context.merchantId,plan))return fallback();
    const route=this.router.route({intentCategory:'UNKNOWN',isOverBudget:false,conversationLength:current.context.conversationLength});
    const selected=route.model==='local'?this.localLlm:this.openai;
    if(route.model==='openai'&&!this.openai.isAvailable())return fallback();
    const tokens={prompt:0,completion:0,total:0};
    const complete:StructuredCompletion=async request=>{
     const result=await selected.completeStructured(request);
     if(result?.usageKnown){tokens.prompt+=result.usage.promptTokens;tokens.completion+=result.usage.completionTokens;tokens.total+=result.usage.totalTokens;}
     return result;
    };
    const candidate=await generateStructuredText(complete,current.messages);
    if(!candidate)return fallback();
    const sessionId=randomUUID();
    const review=await reviewGeneratedText(complete,{schemaVersion:1,scope:'storefront',kind:'reply',merchantId:current.context.merchantId,sessionId,contextVersion:sessionId,candidate,userRequest:current.context.userMessage,
     policy:{authority:'backend_only',grantsActions:false,canonicalFactsAvailable:false},facts:[]});
    if(!review.allowed||review.candidate!==candidate||JSON.stringify({messages,context})!==snapshot)return fallback();
    return{content:candidate,provider:route.model,model:selected.model,tokens,latencyMs:Date.now()-started,
     costEstimate:route.model==='openai'?(tokens.prompt*0.15+tokens.completion*0.6)/1_000_000:0};
   }catch{return fallback();}
  });
 }
}
