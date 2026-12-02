import assert from "node:assert/strict";
import { test } from "node:test";
import { OpenRouterProvider } from "@zyon/conversation-engine";
import { MarketingInterestClassifier } from "./marketing-interest-classifier.js";
import { MarketingEventsHandler } from "./marketing-events.handler.js";

// Human-labelled controlled provider examples: these prove admission and native
// state fences, not real-model accuracy or semantic quality.
async function classifyWire(patch: Record<string, unknown> = {}, value: unknown = {interested:true,evidence:"Quero sabonete",interests:["Sabonete"]}) {
  const usage:any[]=[],moves:any[]=[],saved:any[]=[];let providerCalls=0;
  const requests:any[]=[];
  const model=new OpenRouterProvider({apiKey:"synthetic",baseUrl:"http://127.0.0.1:1",model:"synthetic",fetchFn:async(_url,init)=>{
    providerCalls++;requests.push(JSON.parse(String(init?.body)));
    return Response.json({choices:[{finish_reason:patch.finish??"stop",message:{content:typeof value==="string"?value:JSON.stringify(value),refusal:patch.refusal,
      ...(patch.tools?{tool_calls:[{id:"extra",type:"function",function:{name:"save",arguments:"{}"}}]}:{})}}],
      ...(!patch.missingUsage?{usage:{prompt_tokens:1,completion_tokens:1,total_tokens:patch.badUsage?3:2}}:{})});
  }});
  const classifier=new MarketingInterestClassifier({execute:async(input:any)=>{usage.push(input);}} as never,model);
  let contact:any={id:"contact",stage:"new",version:1,interests:[]};
  const repository={transaction:async(_m:string,_key:string,work:any)=>work({contact:async()=>contact,saveContact:async(next:any)=>{saved.push(next);contact=next;}})};
  const handler=new MarketingEventsHandler({} as never,repository as never,{move:async(...args:any[])=>{moves.push(args);contact={...contact,stage:args[2]};}} as never,
    {} as never,{} as never,classifier,{run:async(_scope:string,work:any)=>work()} as never);
  await handler.classify("audit","c","contact","Quero sabonete","i");
  return {usage,moves,saved,providerCalls,requests,contact};
}
test("expanded marketing rejects refused incomplete and unknown-usage output before CRM effects",async()=>{
  for(const patch of [{finish:"length"},{refusal:"refused"},{missingUsage:true},{badUsage:true},{tools:true}]){
    const f=await classifyWire(patch);
    assert.equal(f.providerCalls,1);assert.equal(f.usage.length,1);
    assert.equal(f.contact.stage,"new");assert.deepEqual(f.contact.interests,[]);assert.deepEqual(f.moves,[]);assert.deepEqual(f.saved,[]);
  }
});
test("expanded marketing strict payload cannot salvage fields or invented literal evidence",async()=>{
  for(const value of ['prefix {"interested":true,"evidence":"Quero sabonete","interests":[]}',
    {interested:true,evidence:"Quero sabonete",interests:["Sabonete"],stage:"purchased"},
    {interested:true,evidence:"Quero sabonete",interests:[7]},
    {interested:true,evidence:"Outra mensagem",interests:["Sabonete"]}]){
    const f=await classifyWire({},value);assert.equal(f.contact.stage,"new");assert.deepEqual(f.saved,[]);assert.deepEqual(f.moves,[]);
  }
});
test("expanded marketing completed typed interest preserves literal evidence and normal CRM transition",async()=>{
  const f=await classifyWire();assert.equal(f.contact.stage,"interested");assert.deepEqual(f.contact.interests,["Sabonete"]);
  assert.equal(f.moves[0][3],"Quero sabonete");assert.equal(f.moves[0][6],"ai");assert.equal(f.saved.length,1);
  assert.equal(f.usage[0].totalTokens,2);assert.equal(f.usage[0].merchantId,"audit");assert.equal(f.providerCalls,1);
  assert.deepEqual(f.requests[0].response_format,{type:"json_object"});
  const contract=JSON.parse(f.requests[0].messages[0].content).outputContract;
  assert.equal(contract.additionalProperties,false);assert.deepEqual(contract.required,["interested","evidence","interests"]);
});
