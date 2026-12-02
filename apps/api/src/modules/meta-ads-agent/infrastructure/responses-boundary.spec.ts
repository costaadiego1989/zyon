import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createHash} from 'node:crypto';
import {CreativeReviewAdapter} from './creative-review.adapter.js';
import {RecommendationAdapter} from './recommendation.adapter.js';
import {readBoundedResponseJson} from '../../../shared/llm/responses-json.js';

const product:any={productId:'p',variantId:'v',name:'Produto',description:'Dados',imageUrl:'https://media.example.test/p.png',priceCents:10000,currency:'BRL',stockQuantity:5,commercialVersion:'version-a'};
const verdict={product_matches:true,observed_prices_cents:[10000],currency:'BRL',unverified_claims:false,uncertain:false};
const campaign:any={id:'campaign-a',draft:{priority:'roas',destination:'store',country:'BR',budget:{amountCents:2000,currency:'BRL',cadence:'daily',startsAt:'2026-12-02T12:00:00Z',endsAt:null}}};
const metrics:any={since:'2026-11-01',until:'2026-12-01',currency:'BRL',spendCents:2000,confirmedRevenueCents:10000,attributedRevenueCents:10000,paidOrders:10,conversations:0,costPerPurchaseCents:200,roas:5,contributionCents:5000,costCoverage:'complete',updatedAt:'2026-12-02T12:00:00Z'};
const suggestion={recommendations:[{campaignId:campaign.id,hypothesis:'Avaliar novo criativo sem prometer retorno.',action:'budget',amountCents:2500,country:null}]};
const envelope=(payload:any,patch:Record<string,unknown>={})=>({status:'completed',output:[{type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text:JSON.stringify(payload)}]}],usage:{input_tokens:100,output_tokens:20,input_tokens_details:{cached_tokens:0}},...patch});
function adapters(patch:Record<string,unknown>={},visual:any=verdict,proposal:any=suggestion){
 let calls=0;const fetchFn:typeof fetch=async(_url,init)=>{calls++;const request=JSON.parse(String(init?.body));assert.equal(request.text.format.strict,true);assert.equal(request.tools,undefined);return new Response(JSON.stringify(envelope(request.text.format.name==='creative_commercial_review'?visual:proposal,patch)));};
 return{creative:new CreativeReviewAdapter({META_ADS_IMAGE_API_KEY:'fixture',META_ADS_IMAGE_SOURCE_HOSTS:'media.example.test'},fetchFn),recommendation:new RecommendationAdapter({META_ADS_ANALYSIS_API_KEY:'fixture'},fetchFn),calls:()=>calls};
}
async function both(f:ReturnType<typeof adapters>){return{visual:await f.creative.review({product,image:Buffer.from('png')}),proposal:await f.recommendation.recommend({merchantId:'store-a',campaigns:[{campaign,metrics}]})};}
test('CLS-04 both actual readers reject contradictory incomplete unmetered or nonassistant envelopes',async()=>{
 const text=JSON.stringify(verdict);
 for(const patch of [{error:{message:'private'}},{incomplete_details:{reason:'max_output_tokens'}},{status:'incomplete'},{usage:null},{usage:{input_tokens:-1,output_tokens:20}},{usage:{input_tokens:100,output_tokens:20,input_tokens_details:{cached_tokens:101}}},{usage:{input_tokens:100,output_tokens:20,total_tokens:999}},{output:[{type:'message',role:'user',status:'completed',content:[{type:'output_text',text}]}]},{output:[{type:'message',status:'in_progress',content:[{type:'output_text',text}]}]},{output:[{type:'message',content:[{type:'refusal',refusal:'no'}]}]},{output:[{type:'function_call',name:'publish',arguments:'{}'}]}]){
  const f=adapters(patch),result=await both(f);assert.equal(result.visual.status,'unavailable',JSON.stringify(patch));assert.deepEqual(result.proposal.recommendations,[],JSON.stringify(patch));assert.equal(f.calls(),2);assert.equal(JSON.stringify(result).includes('private'),false);
 }
});
test('CLS-04 absent assistant identity is rejected through both actual readers',async()=>{
 for(const payload of [verdict,suggestion]){
  const body=envelope(payload);delete (body.output[0] as {role?:string}).role;
  const f=adapters({output:body.output});const result=await both(f);assert.equal(result.visual.status,'unavailable');assert.deepEqual(result.proposal.recommendations,[]);assert.equal(f.calls(),2);
 }
});
test('CLS-05 strict payloads reject extra fields typed mistakes or native commercial mismatch',async()=>{
 for(const [visual,proposal] of [[{...verdict,approved:true},{recommendations:[{...suggestion.recommendations[0],approved:true}]}],[{...verdict,product_matches:'true'},{recommendations:[{...suggestion.recommendations[0],amountCents:'2500'}]}],[{...verdict,observed_prices_cents:[1990]},{recommendations:[{...suggestion.recommendations[0],campaignId:'foreign'}]}],[{...verdict,unverified_claims:true},{recommendations:[{...suggestion.recommendations[0],action:'publish'}]}]] as const){const f=adapters({},visual,proposal),result=await both(f);assert.notEqual(result.visual.status,'verified');assert.deepEqual(result.proposal.recommendations,[]);}
});
test('CLS-05 compatible visual verdict certifies exact image version and proposal stays pending with canonical evidence',async()=>{
 const f=adapters(),result=await both(f);assert.equal(result.visual.status,'verified');assert.equal(result.visual.productVersion,'version-a');assert.equal(result.visual.imageSha256.length,64);const proposal=result.proposal.recommendations[0];assert.ok(proposal);assert.equal(proposal.status,'pending_review');assert.equal(proposal.campaignId,campaign.id);assert.deepEqual(proposal.proposedFields,{budget:{...campaign.draft.budget,amountCents:2500}});assert.equal(proposal.evidence.spendCents,2000);assert.equal(result.proposal.usage!.inputTokens,100);
});
test('CLS-04 actual readers cancel oversized streamed bodies and never admit a certificate or proposal',async()=>{
 let cancellations=0;const fetchFn:typeof fetch=async()=>new Response(new ReadableStream({pull(controller){controller.enqueue(new Uint8Array(1_100_000).fill(32));},cancel(){cancellations++;}}));
 const creative=new CreativeReviewAdapter({META_ADS_IMAGE_API_KEY:'fixture',META_ADS_IMAGE_SOURCE_HOSTS:'media.example.test'},fetchFn);
 const recommendation=new RecommendationAdapter({META_ADS_ANALYSIS_API_KEY:'fixture'},fetchFn);
 assert.equal((await creative.review({product,image:Buffer.from('png')})).status,'unavailable');assert.deepEqual((await recommendation.recommend({merchantId:'store-a',campaigns:[{campaign,metrics}]})).recommendations,[]);assert.equal(cancellations,2);
});
test('CLS-04 body consumption observes cancellation after headers instead of waiting for content',async()=>{
 const controller=new AbortController();let cancelled=false;
 const response=new Response(new ReadableStream({cancel(){cancelled=true;}}));
 const pending=readBoundedResponseJson(response,controller.signal);
 controller.abort(new Error('fixture_deadline'));
 await assert.rejects(pending,{message:'fixture_deadline'});assert.equal(cancelled,true);
});
test('CLS-08 visual admission rejects product or image changed during review and binds exact original facts',async()=>{
 for(const change of ['product','image','both']){
  const current=structuredClone(product),image=Buffer.from('png'),original=Buffer.from(image),originalDigest=createHash('sha256').update(original).digest('hex');let sent:any;
  const fetchFn:typeof fetch=async(_url,init)=>{
   sent=JSON.parse(String(init?.body));
   if(change!=='image'){current.commercialVersion='version-b';current.imageUrl='https://media.example.test/b.png';current.priceCents=20000;}
   if(change!=='product')image[0]=120;
   return new Response(JSON.stringify(envelope(verdict)));
  };
  const result=await new CreativeReviewAdapter({META_ADS_IMAGE_API_KEY:'fixture',META_ADS_IMAGE_SOURCE_HOSTS:'media.example.test'},fetchFn).review({product:current,image});
  assert.equal(result.status,'unavailable',change);assert.equal(result.error,'creative_review_unavailable');assert.equal(result.productVersion,'version-a');assert.equal(result.imageSha256,originalDigest);
  assert.deepEqual(JSON.parse(sent.input[1].content[0].text),{name:product.name,priceCents:10000,currency:'BRL'});assert.equal(sent.input[1].content[1].image_url,product.imageUrl);assert.equal(sent.input[1].content[2].image_url,`data:image/png;base64,${original.toString('base64')}`);
 }
});
