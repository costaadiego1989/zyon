import assert from 'node:assert/strict';
import {test} from 'node:test';
import {ProviderTestBudget} from './llm-provider-budget.js';
import {providerTestEnvironment} from './run-llm-provider-tests.mjs';
import {spawnSync} from 'node:child_process';
const endpoint='https://api.deepseek.com/chat/completions';
const request=()=>({method:'POST',headers:{Authorization:'Bearer fixture-secret-never-log'},body:JSON.stringify({model:'deepseek-chat',messages:[{role:'user',content:'Synthetic JSON test'}],max_tokens:100,stream:false})});
const response=(patch:Record<string,unknown>={})=>new Response(JSON.stringify({id:'request-a',model:'deepseek-flash',choices:[{finish_reason:'stop',message:{role:'assistant',content:'{}'}}],usage:{prompt_tokens:100,completion_tokens:20,total_tokens:120},...patch}));

test('PRE-02 opt-in exact endpoint and request limits precede any provider dispatch',async()=>{
 let calls=0;const transport:typeof fetch=async()=>{calls++;return response();};
 await assert.rejects(new ProviderTestBudget({enabled:false,model:'deepseek-chat',transport}).fetch(endpoint,request()),{message:'provider_test_live_opt_in_required'});
 const budget=new ProviderTestBudget({enabled:true,model:'deepseek-chat',transport});
 for(const url of ['https://other.example/chat/completions','https://api.deepseek.com/responses','http://api.deepseek.com/chat/completions'])await assert.rejects(budget.fetch(url,request()));
 await assert.rejects(budget.fetch(endpoint,{...request(),body:JSON.stringify({model:'deepseek-v4-pro',max_tokens:100})}));
 await assert.rejects(budget.fetch(endpoint,{...request(),body:JSON.stringify({model:'deepseek-chat',max_tokens:801})}));
 assert.equal(calls,0);assert.equal(budget.report().calls,0);
});
test('PRE-02 native reservation and call ceiling hold before each dispatch with measured reconciliation',async()=>{
 let calls=0;let budget:ProviderTestBudget;
 budget=new ProviderTestBudget({enabled:true,model:'deepseek-chat',maxCalls:1,transport:async(_url,init)=>{
  calls++;const current=budget.report();assert.equal(current.calls,1);assert.ok(current.unknownReservationMicrosUSD>5000);assert.equal(init?.redirect,'error');assert.ok(init?.signal);return response();}});
 await budget.fetch(endpoint,request());assert.equal(calls,1);assert.equal(budget.report().estimatedCostMicrosUSD,54);assert.equal(budget.report().unknownReservationMicrosUSD,0);
 await assert.rejects(budget.fetch(endpoint,request()),{message:'provider_test_budget_exhausted'});assert.equal(calls,1);
 const empty=new ProviderTestBudget({enabled:true,model:'deepseek-chat',maxBudgetMicrosUSD:1,transport:async()=>assert.fail('budget must precede dispatch')});
 await assert.rejects(empty.fetch(endpoint,request()),{message:'provider_test_budget_exhausted'});assert.equal(empty.report().calls,0);
});
test('PRE-03 unknown usage timeout and HTTP failure stay unknown and are never retried or leaked',async()=>{
 for(const mode of ['usage','timeout','http','secret']){
  let calls=0;const budget=new ProviderTestBudget({enabled:true,model:'deepseek-chat',transport:async()=>{
   calls++;if(mode==='timeout')throw Error('fixture-secret-never-log');if(mode==='http')return new Response(JSON.stringify({error:{message:'fixture-secret-never-log'}}),{status:429});
   return mode==='secret'?response({id:'fixture-secret-never-log'}):response({usage:null});}});
  try{await budget.fetch(endpoint,request());}catch(error){assert.equal((error as Error).message,'provider_test_outcome_unknown');}
  await assert.rejects(budget.fetch(endpoint,request()),{message:'provider_test_halted'});const report=budget.report();assert.equal(calls,1);assert.equal(report.calls,1);assert.equal(report.stopped,true);assert.equal(report.receipts[0].usage,null);assert.ok(report.unknownReservationMicrosUSD>0);assert.equal(JSON.stringify(report).includes('fixture-secret-never-log'),false);
 }
});
test('PRE-03 requested alias actual model and measured usage are distinct from a price estimate',async()=>{
 const budget=new ProviderTestBudget({enabled:true,model:'deepseek-chat',transport:async()=>response()});await budget.fetch(endpoint,request());
 const report=budget.report(),receipt=report.receipts[0];assert.equal(receipt.requestedModel,'deepseek-chat');assert.equal(receipt.returnedModel,'deepseek-flash');assert.deepEqual(receipt.usage,{input:100,output:20,total:120});assert.equal(receipt.estimatedCostMicrosUSD,54);assert.equal(receipt.requestIdHash?.length,64);assert.equal(report.estimateIsInvoice,false);assert.equal(report.stopped,false);
});
test('PRE-02 deadline and oversized response consumption cannot dispatch again',async()=>{
 const controller=new AbortController();controller.abort();let calls=0;
 const budget=new ProviderTestBudget({enabled:true,model:'deepseek-chat',transport:async()=>{calls++;return new Response(new ReadableStream({pull(c){c.enqueue(new Uint8Array(1_100_000));}}));}});
 await assert.rejects(budget.fetch(endpoint,{...request(),signal:controller.signal}));assert.equal(calls,0);
 await assert.rejects(budget.fetch(endpoint,request()),{message:'provider_test_outcome_unknown'});assert.equal(calls,1);assert.equal(budget.report().stopped,true);
});
test('PRE-02 live child environment carries only the selected model credential and cannot reach other endpoints',()=>{
 const env=providerTestEnvironment({PATH:'keep',DATABASE_URL:'remote-secret',OPENAI_API_KEY:'other-secret',NODE_OPTIONS:'--inspect',HTTPS_PROXY:'untrusted'},
  {DEEPSEEK_API_KEY:'fixture-secret-never-log',DEEPSEEK_MODEL:'deepseek-chat'});
 assert.equal(env.PATH,'keep');assert.equal(env.DEEPSEEK_API_KEY,'fixture-secret-never-log');assert.equal(env.DEEPSEEK_MODEL,'deepseek-chat');
 for(const key of ['DATABASE_URL','OPENAI_API_KEY','NODE_OPTIONS','HTTPS_PROXY'])assert.equal((env as Record<string,string>)[key],undefined);
 const child=spawnSync(process.execPath,['--import',new URL('./llm-provider-live-guard.mjs',import.meta.url).href,'--input-type=module','-e',
  "await fetch('https://example.invalid/private',{method:'POST'}).then(()=>process.exit(9)).catch(error=>{if(error.message!=='provider_test_network_forbidden')process.exit(8);process.stdout.write('blocked');});"],
  {env:{...process.env,RUN_LLM_PROVIDER_TESTS:'1',NODE_OPTIONS:''},encoding:'utf8',timeout:10000});
 assert.equal(child.status,0,child.stderr);assert.equal(child.stdout,'blocked');
});
