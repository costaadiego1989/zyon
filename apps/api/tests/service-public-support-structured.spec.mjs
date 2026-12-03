import assert from 'node:assert/strict';
import test from 'node:test';
import {createPublicSupportModelFixture} from './service-public-support-model-fixture.mjs';
import {reviewGeneratedText} from '../dist/shared/llm/semantic-review.js';

const runId='11111111-1111-4111-8111-111111111111';
const request=(id,purpose='generation',payload={question:'Synthetic question'})=>({
  messages:[{role:'system',content:JSON.stringify({id})},{role:'user',content:JSON.stringify(payload)}],
  responseFormat:{type:'json_object'},purpose,signal:AbortSignal.timeout(5000),maxTokens:600,temperature:0});
const label=verdict=>({verdict,confidence:1,reason:verdict==='ALLOW'?'SUPPORTED':'UNSUPPORTED_CLAIM',claims:[],humanHandoff:'NOT_REQUIRED'});

test('served support fixture preserves completed JSON planning generation and an explicitly labelled bound review',async()=>{
  const events=[],fixture=createPublicSupportModelFixture(runId,event=>events.push(event),[
    {phase:'business.answer-plan',response:{kind:'informational',liveRequests:[]}},
    {phase:'support.answer',response:'Synthetic fixed public answer'},
    {phase:'support.reply-review',response:label('ALLOW')},
  ]);
  const planning=await fixture.client.completeStructured(request('business.answer-plan'));
  assert.deepEqual(JSON.parse(planning.content),{kind:'informational',liveRequests:[]});
  const generation=request('commerce.generated-text');
  generation.messages.splice(1,0,{role:'system',content:'Actual selected public facts'});
  const before=structuredClone(generation.messages),generated=await fixture.client.completeStructured(generation);
  assert.deepEqual(generation.messages,before);assert.deepEqual(JSON.parse(generated.content),{schemaVersion:1,message:'Synthetic fixed public answer'});
  const reviewId='22222222-2222-4222-8222-222222222222';
  const reviewed=await fixture.client.completeStructured(request('commerce.semantic-review','semantic_review',{reviewId,scope:'support',kind:'reply',candidate:'Synthetic fixed public answer'}));
  assert.deepEqual(JSON.parse(reviewed.content),{...label('ALLOW'),schemaVersion:1,reviewId});
  for(const result of [planning,generated,reviewed]){
    assert.equal(result.finishReason,'stop');assert.equal(result.usageKnown,true);
    assert.deepEqual(result.usage,{promptTokens:20,completionTokens:10,totalTokens:30});
  }
  assert.deepEqual(events.map(event=>event.result.phase),['business.answer-plan','support.answer','support.reply-review']);
  assert.deepEqual(events[1].input.messages,before);assert.equal(events.every(event=>event.result.synthetic),true);
  fixture.closeModelScript();
});

test('absent explicit reviews and unknown structured phases cannot become successful semantic admissions',async()=>{
  const none=createPublicSupportModelFixture(runId,()=>assert.fail('absent script cannot emit a completion'));
  assert.equal(await none.client.completeStructured(request('commerce.semantic-review','semantic_review')),null);
  const events=[],fixture=createPublicSupportModelFixture(runId,event=>events.push(event),[{phase:'support.answer',response:'Fixed candidate'}]);
  await fixture.client.completeStructured(request('commerce.generated-text'));
  await assert.rejects(fixture.client.completeStructured(request('commerce.semantic-review','semantic_review')));
  await assert.rejects(fixture.client.completeStructured(request('unregistered.phase')));
  assert.equal(events.length,1);fixture.closeModelScript();
});

test('actual support admission obeys an explicit contextual rejection without scoring candidate words',async()=>{
  const events=[],fixture=createPublicSupportModelFixture(runId,event=>events.push(event),[{phase:'support.reply-review',response:label('REJECT')}]);
  const input={schemaVersion:1,scope:'support',kind:'reply',merchantId:'synthetic-store',sessionId:'synthetic-session',
    contextVersion:'fixed-context',candidate:'Pode contar com isso.',userRequest:'Pode confirmar?',
    policy:{authorization:'backend_only',handoffAssessmentRequired:true},facts:[]};
  const result=await reviewGeneratedText(fixture.client.completeStructured.bind(fixture.client),input);
  assert.equal(result.allowed,false);assert.equal(result.verdict,'blocked');assert.equal(result.reason,'rejected');
  assert.equal(events[0].result.response.reason,'UNSUPPORTED_CLAIM');
  assert.equal(JSON.parse(events[0].input.messages[1].content).candidate,input.candidate);
  assert.equal(JSON.parse(events[0].input.messages[1].content).reviewId,result.reviewId);fixture.closeModelScript();
});
