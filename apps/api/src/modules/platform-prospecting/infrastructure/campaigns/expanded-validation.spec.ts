import assert from "node:assert/strict";
import { test } from "node:test";
import { CampaignPlanningModelAdapter } from "./campaign-planning-model.adapter.js";
import { validatePlanningCriteria } from "../../domain/campaigns/campaign-planning.js";
const scope={ufs:["SP"],cnaes:[{code:"4781400",label:"Clothes"}],cities:[{code:"7107",uf:"SP",label:"Test city"}]};
const criteria={ufs:["SP"],mainCnaes:["4781400"],cityCodes:["7107"],unsupportedConstraints:[]};
function fixture(patch:Record<string,any>={},args:unknown=criteria){
 let calls=0,body:any;
 const tool={id:"call",type:"function",function:{name:"directory_scope",arguments:typeof args==="string"?args:JSON.stringify(args)}};
 const wire={model:"synthetic",choices:[{finish_reason:"tool_calls",message:{role:"assistant",content:null,tool_calls:[tool]}}],usage:{prompt_tokens:1,completion_tokens:1,total_tokens:2},...patch};
 const model=new CampaignPlanningModelAdapter({enabled:true,apiKey:"synthetic",model:"synthetic",timeoutMs:1000,maximumCostCents:10,quote:()=>1},
  async(_url,init)=>{calls++;body=JSON.parse(String(init?.body));return Response.json(wire);});
 return{model,wire,calls:()=>calls,body:()=>body};
}
const request={requestId:"audit",context:"clothing stores in Test city SP",scope};
test("expanded campaign rejects refusal incomplete output unknown usage and invalid tool batches",async()=>{
 for(const mutate of [
  (w:any)=>w.choices[0].finish_reason="length",(w:any)=>w.choices[0].message.refusal="refused",
  (w:any)=>delete w.usage,(w:any)=>w.usage.total_tokens=9,
  (w:any)=>w.choices.push(w.choices[0]),(w:any)=>w.choices[0].message.tool_calls.push(w.choices[0].message.tool_calls[0]),
  (w:any)=>w.choices[0].message.function_call={name:"save",arguments:"{}"},(w:any)=>w.choices[0].message.content="extra prose"
 ]){
  const f=fixture();mutate(f.wire);await assert.rejects(f.model.interpret(request));assert.equal(f.calls(),1);
 }
});
test("expanded campaign completed strict scope keeps native UF CNAE and city restrictions",async()=>{
 const f=fixture();const value=await f.model.interpret(request);assert.deepEqual(validatePlanningCriteria(value,scope),{ufs:["SP"],mainCnaes:["4781400"],cityCodes:["7107"]});
 for(const patch of [{ufs:["RJ"]},{mainCnaes:["9999999"]},{cityCodes:["9999"]}]) assert.throws(()=>validatePlanningCriteria({...value as object,...patch},scope),{message:"context_scope_unsupported"});
 for(const value of [{...criteria,search:"broaden"},{...criteria,unsupportedConstraints:["private condition"]},"prefix {}"]){const bad=fixture({},value);await assert.rejects(bad.model.interpret(request));}
 assert.equal(f.calls(),1);
});
test("expanded campaign empty city restriction is canonical without widening a nonempty city restriction",async()=>{
 const f=fixture({},{...criteria,cityCodes:[]});const noCities={...scope,cities:[]};
 const result=await f.model.interpret({...request,scope:noCities});assert.deepEqual(result,{ufs:["SP"],mainCnaes:["4781400"]});
 assert.deepEqual(validatePlanningCriteria(result,noCities),result);
 const field=f.body().tools[0].function.parameters.properties.cityCodes;
 assert.equal(field.maxItems,0);assert.equal(field.items.enum,undefined);
});
