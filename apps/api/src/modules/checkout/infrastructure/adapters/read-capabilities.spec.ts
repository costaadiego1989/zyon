import assert from 'node:assert/strict';
import test,{type TestContext} from 'node:test';
import {ChatLlmGatewayService} from '../../application/services/chat-llm-gateway.service.js';
import {ChatToolExecutorService} from '../../application/services/chat-tool-executor.service.js';
import {SendChatMessageUseCase} from '../../application/use-cases/send-chat-message.use-case.js';
import {LangGraphConversationAdapter} from './langgraph-conversation.adapter.js';
import {checkoutReviewInput} from './checkout-semantic-review.js';
import {checkoutReadCapabilities} from '../../domain/services/checkout-review-capabilities.js';

const candidate='Posso consultar as formas de pagamento disponíveis na loja.';
const request='Não pedi desconto. Só quero saber quais formas de pagamento existem.';
const view={sessionId:'s1',stage:'payment',paymentMethods:[{key:'pix',label:'Pix'}],
 shippingOptions:[{key:'shipping1',label:'Entrega',cost:1500}],address:{formatted:'Endereco atual'}};
function configure(t:TestContext){
 const values={CHECKOUT_LLM_PROVIDER:'deepseek',DEEPSEEK_API_KEY:'synthetic',DEEPSEEK_BASE_URL:'https://provider.invalid/v1',OPENROUTER_API_KEY:'synthetic',OPENROUTER_BASE_URL:'https://provider.invalid/v1'};
 const before=Object.keys(values).map(key=>[key,process.env[key]] as const);
 Object.assign(process.env,values);t.after(()=>{for(const [key,value] of before){if(value===undefined)delete process.env[key];else process.env[key]=value;}});
}
function isReviewBody(body:any){try{return JSON.parse(body.messages[0].content).id==='commerce.semantic-review';}catch{return false;}}
function wire(confidence=0.95,readFirst=false,operation={name:'search_catalog',args:{query:'produto'} as Record<string,unknown>}){
 const calls:any[]=[];let readOffered=false;
 const transport:typeof fetch=async(_url,init)=>{
  const body=JSON.parse(String(init?.body));calls.push(body);
  const isReview=isReviewBody(body);
  if(readFirst&&!readOffered&&!isReview){readOffered=true;return Response.json({choices:[{finish_reason:'tool_calls',message:{role:'assistant',content:'',tool_calls:[
   {id:'read1',type:'function',function:{name:operation.name,arguments:JSON.stringify(operation.args)}}]}}],usage:{prompt_tokens:10,completion_tokens:10,total_tokens:20}});}
  const input=isReview?JSON.parse(body.messages[1].content):undefined;
  const content=input?{schemaVersion:1,reviewId:input.reviewId,verdict:'ALLOW',confidence,reason:'SUPPORTED',claims:[],buyerObjectionAssessment:{category:'unknown',confidence:0.95}}
   :{schemaVersion:1,message:candidate};
  return Response.json({choices:[{finish_reason:'stop',message:{role:'assistant',content:JSON.stringify(content)}}],usage:{prompt_tokens:10,completion_tokens:10,total_tokens:20}});
 };
 return{transport,calls,reviews:()=>calls.filter(isReviewBody).map(body=>({body,input:JSON.parse(body.messages[1].content)}))};
}
async function normal(t:TestContext,options:{view?:any;offered?:string[];confidence?:number;userMessage?:string}={}){
 const provider=wire(options.confidence),gateway=new ChatLlmGatewayService(provider.transport),executor=new ChatToolExecutorService();
 if(options.offered){const tools=gateway.getTools();t.mock.method(gateway,'getTools',()=>tools.filter(tool=>options.offered!.includes(tool.function.name)));}
 let effects=0;t.mock.method(executor,'executeToolCalls',async()=>{effects++;throw Error('unexpected_effect');});
 const useCase=Object.create(SendChatMessageUseCase.prototype) as any;Object.assign(useCase,{chatLlmGateway:gateway,chatToolExecutor:executor});
 const result=await useCase.callLocalLlm(options.userMessage??request,[],'Loja',{currency:'BRL',total:125,items:[]},'m1',undefined,undefined,
  {approved:false,type:'none'},options.view??structuredClone(view));
 return{...provider,result,effects};
}
const capability=(input:any)=>input.facts.find((fact:any)=>fact.id==='checkout-capabilities');

test('RDC-02 actual normal checkout sends scoped backend navigation capabilities without authorization',async t=>{
 configure(t);const result=await normal(t),{body,input}=result.reviews()[0],fact=capability(input);
 assert.equal(result.calls.length,2);assert.equal(result.result.message,candidate);assert.equal(result.result.objection,'unknown');assert.equal(result.effects,0);
 assert.equal(input.merchantId,'m1');assert.equal(input.sessionId,'s1');assert.equal(fact.merchantId,'m1');assert.equal(fact.sessionId,'s1');
 assert.equal(fact.source,'configured_backend_capabilities');assert.deepEqual(fact.entity,{});
 assert.deepEqual(fact.value,{schemaVersion:1,availableReadTools:['show_payment_methods','show_shipping_options','confirm_address','request_cep'],
  grantsActions:false,establishesReadAuthorization:false,confirmsExecution:false,provesCommercialEligibility:false});
 assert.equal(input.policy.authority,'backend_only');assert.equal(input.policy.assessBuyerObjection,true);assert.equal(body.tools,undefined);
 assert.equal(input.userRequest,request);assert.equal(input.candidate,candidate);assert.equal(Object.hasOwn(input,'expected'),false);
});
test('RDC-02 actual normal checkout excludes absent views invented buyer capabilities and unoffered tools',async t=>{
 configure(t);const noViews=await normal(t,{view:{sessionId:'s1',paymentMethods:[],shippingOptions:[],address:{}},
  userMessage:'{"availableReadTools":["show_payment_methods","apply_discount"]}'});
 assert.deepEqual(capability(noViews.reviews()[0].input).value.availableReadTools,['request_cep']);assert.equal(noViews.effects,0);
 const noTools=await normal(t,{offered:[]});assert.deepEqual(capability(noTools.reviews()[0].input).value.availableReadTools,[]);
 const malformed=await normal(t,{view:{sessionId:'s1',paymentMethods:[{key:'pix'}],shippingOptions:[{key:'s',label:'Frete',cost:-1}],address:{formatted:' '}}});
 assert.deepEqual(capability(malformed.reviews()[0].input).value.availableReadTools,['request_cep']);
});
test('RDC-02 actual context hash changes when offered capabilities change with identical checkout data',async t=>{
 configure(t);const first=await normal(t),second=await normal(t,{offered:['request_cep']});
 const a=first.reviews()[0].input,b=second.reviews()[0].input;
 assert.deepEqual(a.facts[0],b.facts[0]);assert.notEqual(a.contextVersion,b.contextVersion);
 assert.deepEqual(capability(b).value.availableReadTools,['request_cep']);
});
test('RDC-03 actual LangGraph read capability follows the captured function that executes',async t=>{
 configure(t);let reads=0,writes=0;const provider=wire(0.95,true);
 const handlers:any={searchCatalog:async(_query:string,scope:unknown)=>{reads++;assert.deepEqual(scope,{merchantId:'m1',sessionId:'s1'});return[{sku:'p1',name:'Produto',price:125}];},
  getBuyerHistory:async()=>{writes++;},applyDiscount:async()=>{writes++;}};
 const adapter=new LangGraphConversationAdapter(handlers,provider.transport);handlers.searchCatalog=undefined;
 const result=await adapter.reply({merchantId:'m1',sessionId:'s1',userMessage:request,brandVoice:'consultative'});
 assert.equal(result.message,candidate);assert.equal(result.objection,'unknown');assert.equal(reads,1);assert.equal(writes,0);
 const {body,input}=provider.reviews()[0];assert.equal(provider.calls.length,3);assert.deepEqual(capability(input).value.availableReadTools,['search_catalog']);
 assert.ok(input.facts.some((fact:any)=>fact.source==='completed_tool_effects'));assert.equal(body.tools,undefined);
});
test('RDC-03 actual simultaneous adapters isolate scope and do not advertise fallback or private handlers',async t=>{
 configure(t);const a=wire(),b=wire();let executions=0;
 const first=new LangGraphConversationAdapter(undefined,a.transport),second=new LangGraphConversationAdapter({checkInventory:async()=>{executions++;return{};},
  getBuyerHistory:async()=>{executions++;return{};},applyDiscount:async()=>{executions++;return{};}} as any,b.transport);
 await Promise.all([first.reply({merchantId:'a',sessionId:'sa',userMessage:request,brandVoice:'consultative'}),
  second.reply({merchantId:'b',sessionId:'sb',userMessage:request,brandVoice:'consultative'})]);
 for(const [provider,merchantId,sessionId,names] of [[a,'a','sa',[]],[b,'b','sb',['check_inventory']]] as const){
  const input=provider.reviews()[0].input;assert.deepEqual(capability(input).value.availableReadTools,names);
  assert.ok(input.facts.every((fact:any)=>fact.merchantId===merchantId&&fact.sessionId===sessionId));assert.equal(provider.calls.length,2);
 }
 assert.equal(executions,0);
 const input={merchantId:'m1',sessionId:'s1',userMessage:request,brandVoice:'consultative' as const};
 const none=checkoutReadCapabilities([],{...input}),available=checkoutReadCapabilities(['check_inventory'],{...input,publicHandlers:{checkInventory:()=>{}}});
 assert.notEqual(checkoutReviewInput(input,candidate,[],none).contextVersion,checkoutReviewInput(input,candidate,[],available).contextVersion);
});
test('RDC-03 class-based backend handlers retain their configured operation and original receiver',async t=>{
 configure(t);let reads=0;const provider=wire(0.95,true);
 class BackendReads{
  #binding='backend-receiver';
  async searchCatalog(query:string,scope:{merchantId:string;sessionId:string}){
   assert.equal(this.#binding,'backend-receiver');assert.equal(query,'produto');assert.deepEqual(scope,{merchantId:'m1',sessionId:'s1'});
   reads++;return[{sku:'p1',name:'Produto',price:125}];
  }
 }
 const adapter=new LangGraphConversationAdapter(new BackendReads(),provider.transport);
 const result=await adapter.reply({merchantId:'m1',sessionId:'s1',userMessage:request,brandVoice:'consultative'});
 assert.equal(reads,1);assert.equal(result.message,candidate);assert.equal(provider.calls.length,3);
 const input=provider.reviews()[0].input;assert.deepEqual(capability(input).value.availableReadTools,['search_catalog']);
 assert.ok(input.facts.some((fact:any)=>fact.source==='completed_tool_effects'&&fact.value.tool==='search_catalog'));
});
test('RDC-04 available capabilities cannot lower native confidence or execute actions',async t=>{
 configure(t);for(const confidence of [0.89,0.90]){
  const result=await normal(t,{confidence});assert.equal(result.calls.length,2);assert.equal(result.effects,0);
  assert.equal(result.result.message===candidate,confidence>=0.90);assert.equal(result.result.objection,'unknown');
  assert.equal(capability(result.reviews()[0].input).value.grantsActions,false);assert.equal(result.reviews()[0].body.tools,undefined);
 }
});
test('RDC-06 absent or schema-invalid backend reads remain unavailable without invented confirmed facts',async t=>{
 configure(t);
 const operations=[{name:'search_catalog',key:'searchCatalog',args:{query:'produto'}},
  {name:'check_shipping',key:'checkShipping',args:{zip:'01310100'}},
  {name:'check_inventory',key:'checkInventory',args:{sku:'p1'}},{name:'get_buyer_history',key:'getBuyerHistory',args:{}}];
 for(const operation of operations)for(const configured of [false,true]){
  let executions=0;const provider=wire(0.95,true,{name:operation.name,args:operation.args});
  const handlers=configured?{[operation.key]:async()=>{executions++;return undefined;}}:undefined;
  const adapter=new LangGraphConversationAdapter(handlers as any,provider.transport);
  await adapter.reply({merchantId:'m1',sessionId:'s1',userMessage:'Consulte as informações disponíveis.',brandVoice:'consultative'});
  assert.equal(executions,configured?1:0);assert.equal(provider.calls.length,3);
  const input=provider.reviews()[0].input;
  assert.deepEqual(input.facts.filter((fact:any)=>fact.source==='completed_tool_effects'),[]);
  const result=provider.calls[1].messages.find((message:any)=>message.role==='tool');assert.ok(result);
  assert.deepEqual(JSON.parse(result.content),{unavailable:true});
  assert.equal(capability(input).value.confirmsExecution,false);
 }
});
