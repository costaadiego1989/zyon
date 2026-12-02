import assert from 'node:assert/strict';
import {test} from 'node:test';
import {AIGatewayService} from './ai-gateway.service.js';
import {LocalLLMProvider} from './local-llm-provider.js';
import {OpenRouterProvider} from './openrouter-provider.js';
import {ModelRouter} from './model-router.js';
import {BudgetTrackerService} from './budget-tracker.service.js';

const candidate='Posso ajudar a consultar as opções da loja.';
const context={merchantId:'store-a',userMessage:'Não pedi desconto; quais opções existem?',conversationLength:2};
const wire=(content:string,patch:Record<string,unknown>={})=>({choices:[{finish_reason:'stop',message:{role:'assistant',content}}],usage:{prompt_tokens:4,completion_tokens:4,total_tokens:8},...patch});
function setup(options:{over?:boolean;badGeneration?:boolean;reject?:boolean;fail?:boolean;badReview?:boolean;reservation?:number;budget?:BudgetTrackerService;observeDispatch?:()=>void}={}){
 const requests:any[]=[];let increments=0;
 const fetchFn:typeof fetch=async(_url,init)=>{
  const request=JSON.parse(String(init?.body));requests.push(request);
  options.observeDispatch?.();
  if(options.fail)throw new Error('unknown outcome');
  if(requests.length===1)return new Response(JSON.stringify(wire(options.badGeneration?candidate:JSON.stringify({schemaVersion:1,message:candidate}))));
  const input=JSON.parse(request.messages[1].content);
  assert.equal(input.candidate,candidate);assert.equal(input.merchantId,context.merchantId);assert.equal(input.userRequest,context.userMessage);assert.deepEqual(input.facts,[]);
  return new Response(JSON.stringify(wire(JSON.stringify({schemaVersion:1,reviewId:input.reviewId,verdict:options.reject?'REJECT':'ALLOW',confidence:1,reason:options.reject?'UNSUPPORTED_CLAIM':'SUPPORTED',claims:[]}),options.badReview?{usage:undefined}:{})));
 };
 const local=new LocalLLMProvider({fetchFn}),cloud=new OpenRouterProvider({apiKey:'fixture',fetchFn});
 const budget={isOverBudget:async()=>options.over??false,increment:async()=>{increments++;return options.reservation??1;}};
 return{gateway:new AIGatewayService(local,cloud,options.budget??budget as any),requests,increments:()=>increments};
}
test('CLS-02 actual legacy gateway admits exact structured candidate only after contextual review',async()=>{
 const f=setup();const result=await f.gateway.routeAndCall([{role:'user',content:context.userMessage}],context);
 assert.equal(result.content,candidate);assert.equal(result.provider,'local');assert.deepEqual(result.tokens,{prompt:8,completion:8,total:16});
 assert.equal(f.requests.length,2);assert.equal(f.increments(),1);for(const request of f.requests){assert.equal(request.response_format.type,'json_object');assert.equal(request.tools,undefined);}
});
test('CLS-02 budget or unavailable reservation returns native guidance with no model dispatch',async()=>{
 for(const options of [{over:true},{reservation:0}]){const f=setup(options);const result=await f.gateway.routeAndCall([],context);assert.equal(result.provider,'fallback');assert.equal(result.model,'none');assert.equal(result.content,'Como posso ajudá-lo?');assert.equal(f.requests.length,0);}
});
test('CLS-02 actual native budget reserves generation and review before dispatch and blocks the next near-limit request',async()=>{
 let stored=1997;
 const tracker=new BudgetTrackerService({get:async()=>String(stored),incrby:async(_key:string,delta:number)=>{stored+=delta;return stored;},expire:async()=>1});
 const f=setup({budget:tracker,observeDispatch:()=>assert.equal(stored,1999,'both calls reserved before either dispatch')});
 const first=await f.gateway.routeAndCall([],context);assert.equal(first.provider,'local');assert.equal(first.content,candidate);assert.equal(stored,1999);assert.equal(f.requests.length,2);
 const second=await f.gateway.routeAndCall([],context);assert.equal(second.provider,'fallback');assert.equal(second.content,'Como posso ajudá-lo?');assert.equal(stored,2001);assert.equal(f.requests.length,2,'the remaining single unit cannot buy two calls');
});
test('CLS-02 invalid generation review or uncertain provider never leaks candidate or retries',async()=>{
 for(const options of [{badGeneration:true},{reject:true},{fail:true},{badReview:true}]){const f=setup(options);const result=await f.gateway.routeAndCall([],context);assert.equal(result.content,'Como posso ajudá-lo?');assert.equal(result.provider,'fallback');assert.equal(f.requests.length,options.reject||options.badReview?2:1);}
});
test('CLS-01 both exposed providers reject refused incomplete tool and unmetered wire',async()=>{
 for(const patch of [{usage:undefined},{error:{message:'private'}},{choices:[{finish_reason:'stop',message:{content:candidate}},{finish_reason:'stop',message:{content:candidate}}]},{choices:[{finish_reason:'stop',message:{content:candidate,refusal:{text:'no'}}}]},{choices:[{finish_reason:'length',message:{content:candidate}}]},{choices:[{finish_reason:'stop',message:{content:candidate,refusal:'no'}}]},{choices:[{finish_reason:'stop',message:{content:candidate,tool_calls:[{id:'x',type:'function',function:{name:'pay',arguments:'{}'}}]}}]},{usage:{prompt_tokens:-1,completion_tokens:4,total_tokens:3}}]){
  const fetchFn:typeof fetch=async()=>new Response(JSON.stringify(wire(candidate,patch)));
  assert.equal(await new LocalLLMProvider({fetchFn}).chat({messages:[]}),null);
  await assert.rejects(new OpenRouterProvider({apiKey:'fixture',fetchFn}).chat({messages:[]}));
 }
});
test('CLS-01 exposed providers preserve measured terminal content and usage',async()=>{
 const fetchFn:typeof fetch=async()=>new Response(JSON.stringify(wire(candidate)));
 const expected={content:candidate,usage:{prompt_tokens:4,completion_tokens:4,total_tokens:8}};
 assert.deepEqual(await new LocalLLMProvider({fetchFn}).chat({messages:[]}),expected);
 assert.deepEqual(await new OpenRouterProvider({apiKey:'fixture',fetchFn}).chat({messages:[]}),expected);
});
test('CLS-02 lexical intent and randomness grant no route or invented confidence',()=>{
 const router=new ModelRouter();for(const message of ['price help compare','hello cart','Não quero negociar'])assert.deepEqual(router.detectIntent(message),{category:'UNKNOWN',confidence:0});
 assert.equal(router.route({intentCategory:'SIMPLE',isOverBudget:false,conversationLength:2}).model,'local');
 assert.equal(router.route({intentCategory:'COMPLEX',isOverBudget:true,conversationLength:99}).model,'local');
});
