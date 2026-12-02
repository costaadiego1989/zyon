import assert from 'node:assert/strict';
import {test} from 'node:test';
import {MetaAdsAssistantAdapter} from './meta-ads-assistant.adapter.js';
import {isAutomationRequest,receiveAutomationAnswer} from './automation-briefing.js';
import type {AssistantCampaignProgress} from '@zyon/shared-types';

function fixture(message:string,initial:AssistantCampaignProgress|null=null,history:any[]=[]){
 let progress=structuredClone(initial);let writes=0;const now=new Date('2026-12-02T12:00:00Z');
 const input={scope:{merchantId:'store-a',actorId:'owner-a',context:'meta-ads'},threadId:'thread-a',turnId:'turn-a',leaseToken:'lease-a'};
 const turn={id:'turn-a',status:'running',leaseToken:'lease-a',leaseUntil:'2026-12-02T12:01:00Z',message,providerRequests:[],ordinal:2};
 const conversations={atomic:async(_scope:any,_id:any,work:any)=>work({thread:{campaignProgress:progress},turn:async()=>turn,setProgress:async(value:any)=>{writes++;progress=structuredClone(value);}}),turns:async()=>({turns:history})};
 const adapter=new MetaAdsAssistantAdapter({conversations,service:{billing:{requireAccess:async()=>{}}},authorizeActor:async()=>{},authorizeTool:async()=>{},clock:()=>now} as any);
 return{run:()=>adapter.prepareTurn(input),progress:()=>progress,writes:()=>writes};
}
test('CLS-03 actual pre-model preparation never starts automation from negated quoted historical or ambiguous prose',async()=>{
 for(const message of ['Não quero configurar o modo automático','Ontem pedi para configurar o modo automático','Ele disse "quero ativar o modo automático"','Quero entender antes de configurar o modo automático','Se eu quiser configurar o modo automático depois, tudo bem?']){
  const f=fixture(message);await f.run();assert.equal(f.progress(),null,message);assert.equal(f.writes(),0,message);assert.equal(isAutomationRequest(message),false,message);
 }
});
test('CLS-03 actual pre-model preparation preserves automation on arbitrary campaign mentions',async()=>{
 const initial=receiveAutomationAnswer(null,'','original',true)!;
 for(const message of ['Não quero criar campanha, quero manter a automação','Ontem tentei criar campanha','Ele disse "criar campanha"','Por que criar campanha agora?']){
  const f=fixture(message,initial);await f.run();const result=f.progress()!;assert.equal(result.planningKind,'automation',message);assert.deepEqual(result.draft,initial.draft);assert.equal(result.approvalPreference,'manual');assert.equal(result.campaignId,null);
 }
});
test('CLS-03 closed affirmative commands retain guided state and exact native field capture',async()=>{
 for(const message of ['Quero configurar o modo automático','Quero configurar o modo automático. Me conduza uma pergunta de cada vez.']){const f=fixture(message);await f.run();assert.equal(f.progress()!.planningKind,'automation');assert.equal(f.progress()!.approvalPreference,'manual');assert.equal(f.progress()!.campaignId,null);}
 const initial=receiveAutomationAnswer(null,'','original',true)!;
 const f=fixture('Quero criar uma campanha',initial);await f.run();assert.equal(f.progress()!.planningKind,'campaign');assert.deepEqual(f.progress()!.draft,initial.draft);
 initial.automationBriefing!.scope={variantIds:['variant-a'],campaignIds:[],allowNewCampaigns:true,actions:['pause'],destination:'store',priority:'paid_sales',country:'BR'};
 const money=fixture('R$ 100',initial);await money.run();assert.equal(money.progress()!.automationBriefing!.limits.campaignCeilingCents,10000);assert.equal(money.progress()!.planningKind,'automation');assert.equal(money.progress()!.campaignId,null);
});
test('CLS-03 negated historical creation does not resurrect a checklist before free prose interpretation',async()=>{
 const f=fixture('Na loja',null,[{id:'previous',ordinal:1,status:'completed',message:'Não quero outra campanha'}]);await f.run();assert.equal(f.progress(),null);assert.equal(f.writes(),0);
});
