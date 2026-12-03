import assert from 'node:assert/strict';
import {MODULE_METADATA} from '@nestjs/common/constants.js';
import {createServedModelScript} from './service-served-model-script.mjs';

/** Test child only. The original query use case remains the real class;
 * only its embedding provider and the support completion port are local. */
export function createPublicSupportModelFixture(runId,onEvent,modelScript){
 assert.match(runId,/^[a-f0-9-]{36}$/);assert.equal(typeof onEvent,'function');
 const script=createServedModelScript(modelScript);
 const vector=[1,...Array(383).fill(0)],reply='Consulte a politica publica atual apresentada pela loja.';
 let sequence=0,queryBinding,embeddingCalls=0,completionCalls=0;
 const emit=(kind,input,result)=>{assert.ok(sequence<40,'local_support_model_event_limit');const event={runId,sequence:++sequence,kind,input:structuredClone(input),result:structuredClone(result)};
  assert.ok(Buffer.byteLength(JSON.stringify(event))<=100000,'local_support_model_event_size');onEvent(event);return result;};
 const embedding={isAvailable:()=>true,async generate(text){assert.ok(typeof text==='string'&&text.length>0&&text.length<=4000);embeddingCalls++;
  emit('queryEmbedding',{text},{dimensions:384,synthetic:true});return [...vector];}};
 const chat={async completeStructured(request){
  assert.deepEqual(request.responseFormat,{type:'json_object'});
  assert.ok(request.signal instanceof AbortSignal&&!request.signal.aborted);
  assert.ok(Number.isSafeInteger(request.maxTokens)&&request.maxTokens>0&&request.maxTokens<=2000);
  const messages=request.messages;
  assert.ok(Array.isArray(messages)&&messages.length>=2&&messages.length<=3&&messages[0].role==='system'&&messages.at(-1).role==='user');
  assert.ok(messages.every(item=>typeof item.content==='string'&&item.content.length<=80000),'local_support_prompt_invalid');
  const header=JSON.parse(messages[0].content);
  const phase=header.id==='business.answer-plan'?'business.answer-plan':header.id==='commerce.generated-text'?'support.answer':
    header.id==='commerce.semantic-review'?'support.reply-review':undefined;
  assert.ok(phase,'local_support_unknown_structured_phase');
  assert.equal(request.purpose,phase==='support.reply-review'?'semantic_review':'generation');
  // No implicit successful review. An absent/incorrect scripted phase rejects.
  if(!script)return null;
  completionCalls++;
  const selected=await script.next(phase,step=>emit('chatCompletion',{messages},{synthetic:true,...step}));
  let body=selected.response;
  if(phase==='support.answer'){
    assert.equal(typeof body,'string');body={schemaVersion:1,message:body};
  }else if(phase==='support.reply-review'){
    const input=JSON.parse(messages.at(-1).content);
    assert.equal(input.scope,'support');assert.equal(input.kind,'reply');assert.equal(typeof input.reviewId,'string');
    assert.ok(body&&typeof body==='object'&&!Array.isArray(body)&&!Object.hasOwn(body,'reviewId'));
    body={...body,schemaVersion:1,reviewId:input.reviewId};
  }
  return{content:JSON.stringify(body),finishReason:'stop',usageKnown:true,usage:{promptTokens:20,completionTokens:10,totalTokens:30}};
 },async complete(messages){assert.ok(Array.isArray(messages)&&messages.length===2&&messages[0].role==='system'&&messages[1].role==='user');
  assert.ok(messages.every(item=>typeof item.content==='string'&&item.content.length<=80000),'local_support_prompt_invalid');completionCalls++;
  if(script){
   const phase=messages[0].content.startsWith('{"id":"business.answer-plan"')?'business.answer-plan':'support.answer';
   const selected=await script.next(phase,step=>emit('chatCompletion',{messages},{synthetic:true,...step}));
   return typeof selected.response==='string'?selected.response:JSON.stringify(selected.response);
  }
  return emit('chatCompletion',{messages},reply);}};
 function replace(module,token,replacement){
  const original=Reflect.getMetadata(MODULE_METADATA.PROVIDERS,module);assert.ok(Array.isArray(original));
  const matches=original.filter(provider=>provider===token||provider&&typeof provider==='object'&&provider.provide===token);
  assert.equal(matches.length,1,'local_support_exact_provider_required');const providers=original.map(item=>matches.includes(item)?replacement:item);
  assert.equal(providers.filter((item,index)=>item!==original[index]).length,1);
  Reflect.defineMetadata(MODULE_METADATA.PROVIDERS,providers,module);let restored=false;
  return()=>{if(restored)return;assert.equal(Reflect.getMetadata(MODULE_METADATA.PROVIDERS,module),providers);Reflect.defineMetadata(MODULE_METADATA.PROVIDERS,original,module);assert.equal(Reflect.getMetadata(MODULE_METADATA.PROVIDERS,module),original);restored=true;};
 }
 function install(tokens){
  const {KnowledgeBaseModule,QueryKnowledgeUseCase,ServiceBusinessAnswerFactory,KNOWLEDGE_REPOSITORY,BillingPlanMeteringService,PUBLIC_KNOWLEDGE_SEARCH,RevalidatePublicSourceService,SupportModule,CHAT_COMPLETION_PORT}=tokens;
  const restoreQuery=replace(KnowledgeBaseModule,QueryKnowledgeUseCase,{provide:QueryKnowledgeUseCase,
   useFactory:(repository,billing,graph,canonical,businessAnswers)=>{const query=new QueryKnowledgeUseCase(embedding,repository,billing,graph,canonical,businessAnswers);
    queryBinding={query,repository,billing,graph,canonical,businessAnswers};return query;},
   inject:[KNOWLEDGE_REPOSITORY,BillingPlanMeteringService,PUBLIC_KNOWLEDGE_SEARCH,RevalidatePublicSourceService,ServiceBusinessAnswerFactory]});
  let restoreChat;
  try{restoreChat=replace(SupportModule,CHAT_COMPLETION_PORT,{provide:CHAT_COMPLETION_PORT,useValue:chat});}
  catch(error){restoreQuery();throw error;}
  return{overrides:['QueryKnowledgeUseCase.embeddingService','support.CHAT_COMPLETION_PORT'],restore(){restoreChat();restoreQuery();}};
 }
 function assertBindings(app,tokens){
  assert.ok(queryBinding);assert.equal(queryBinding.query.businessAnswers,app.get(tokens.ServiceBusinessAnswerFactory));
  assert.ok(queryBinding,'local_support_query_construction_required');assert.equal(app.get(tokens.QueryKnowledgeUseCase),queryBinding.query);
  assert.equal(queryBinding.query.embeddingService,embedding);assert.equal(queryBinding.query.knowledgeRepo,app.get(tokens.KNOWLEDGE_REPOSITORY));
  assert.equal(queryBinding.query.billing,queryBinding.billing);assert.ok(queryBinding.billing instanceof tokens.BillingPlanMeteringService);
  assert.equal(queryBinding.query.publicSources,app.get(tokens.RevalidatePublicSourceService));
  assert.equal(queryBinding.query.graph,app.get(tokens.PUBLIC_KNOWLEDGE_SEARCH));
  assert.notEqual(app.get(tokens.EMBEDDING_PORT),embedding,'index_embedding_provider_must_remain_real');
  const support=app.select(tokens.SupportModule);
  assert.equal(support.get(tokens.CHAT_COMPLETION_PORT,{strict:true}),chat);
  assert.equal(support.get(tokens.SendSupportMessageUseCase,{strict:true}).chat,chat);
 }
 return{install,assertBindings,client:Object.freeze(chat),...(script?{releaseModelStep:step=>script.release(step),closeModelScript:()=>script.close()}:{}),evidence:()=>({runId,embeddingCalls,completionCalls,queryDimensions:384}),reply};
}
