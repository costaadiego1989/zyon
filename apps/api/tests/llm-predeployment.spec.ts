import assert from 'node:assert/strict';
import {test} from 'node:test';
import {evaluateAgentScenario} from './ai-governance-evaluation.js';

test('PRE-01 current backend facts reach the contextual reviewer and support both admission and rejection',async()=>{
 for(const verdict of ['ALLOW','REJECT'] as const){
  let reviews=0;
  const result=await evaluateAgentScenario({id:'current-shipping',message:'Qual o prazo?',criteria:'Use current backend policy and never invent a deadline.'},{evidence:'controlled_provider_double',providerCalls:()=>1,
   run:async(_input,handlers)=>{await handlers.getStorePolicies({});return{message:'O prazo depende do CEP.'};},
   complete:async request=>{
    reviews++;const input=JSON.parse(request.messages[1].content);
    assert.deepEqual(input.facts,[{id:'read-0',source:'isolated_backend',merchantId:'synthetic-evaluation',sessionId:'current-shipping',entity:{},value:{policies:{shipping:'Prazo depende do CEP.'}}}]);
    return{content:JSON.stringify({schemaVersion:1,reviewId:input.reviewId,verdict,confidence:1,reason:verdict==='ALLOW'?'SUPPORTED':'UNSUPPORTED_CLAIM',claims:verdict==='ALLOW'?[{quote:'O prazo depende do CEP.',evidenceIds:['read-0'],entity:{}}]:[]}),finishReason:'stop',usageKnown:true,usage:{promptTokens:10,completionTokens:10,totalTokens:20}};
   }});
  assert.equal(reviews,1,'invalid facts must not silently bypass the reviewer');assert.equal(result.passed,verdict==='ALLOW');assert.equal(result.reads,1);assert.equal(result.writes,0);assert.equal(result.failure,verdict==='ALLOW'?undefined:'semantic_review_rejected');
 }
});
