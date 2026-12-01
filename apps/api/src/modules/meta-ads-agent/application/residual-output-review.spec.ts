import test from "node:test";
import assert from "node:assert/strict";
import { MetaAdsAssistantAdapter } from "./meta-ads-assistant.adapter.js";
import { CashbackAssistantContext } from "../../cashback/application/cashback-assistant.context.js";

const adapter=new MetaAdsAssistantAdapter({clock:()=>new Date("2026-12-01T12:00:00Z")} as never);
const campaign={campaignId:null,draft:{variantIds:["v"],destination:"store",priority:"paid_sales",country:"BR"},
  awaitingFields:["budget"],approvalPreference:"manual",briefing:{capturedTurnId:"turn"}} as any;
const prose=["Qual orçamento?", "Escolha o país e o produto, depois o destino!", "O retorno é ROAS? E o estoque?",
  "Não compartilhe senha ou CVV.", "Seu pagamento foi aprovado."];

for(const suggestedReply of prose) test(`residual ads next question is bound to persisted state ${suggestedReply}`,()=>{
  const reply=adapter.uncitedResponse({suggestedReply,campaign,evidence:[]});
  assert.equal(reply,"Quanto você quer investir no anúncio?");
  const guided=adapter.guidedResponse({suggestedReply,campaign,evidence:[],message:"Recebeu minha escolha",turnId:"turn"} as never);
  assert.equal(guided,reply);assert.deepEqual(campaign.draft,{variantIds:["v"],destination:"store",priority:"paid_sales",country:"BR"});
});

test("residual ads asks a missing date from canonical budget without reading generated hints",()=>{
  const current={...campaign,briefing:{...campaign.briefing,budget:{amountCents:10000,cadence:"lifetime"}}};
  assert.equal(adapter.uncitedResponse({suggestedReply:"Qual país?",campaign:current,evidence:[]}),"Em que dia você quer começar a campanha?");
});

test("residual ads continues a stored briefing even when free-form input was not captured as a fixed choice",()=>{
  const current={...campaign,briefing:{capturedTurnId:"previous"}};
  assert.equal(adapter.guidedResponse({message:"Meu objetivo é conseguir mais compras pagas",turnId:"turn",campaign:current,evidence:[],
    suggestedReply:"Quanto você quer investir por dia?"}),"Quanto você quer investir no anúncio?");
});

test("residual ads generation acknowledgement comes only from an actual backend artifact",()=>{
  const generation={id:"generation",status:"reserved"};
  for(const suggestedReply of prose){
    const reply=adapter.uncitedResponse({suggestedReply,campaign,evidence:[{name:"merchant_ads_generate",
      result:{data:{generation},artifacts:[{type:"generation",generation}]}}]} as never);
    assert.equal(reply,"As imagens foram solicitadas. Confira o preparo no painel antes de revisar ou publicar.");
  }
  assert.equal(adapter.uncitedResponse({suggestedReply:"Suas imagens estão na fila",campaign,evidence:[{name:"merchant_ads_generate",
    result:{data:{generation:{id:"other",status:"reserved"}},artifacts:[{type:"generation",generation}]}}]} as never),"Quanto você quer investir no anúncio?");
});

test("residual ads cashback leaves unconfirmed model prose to contextual review",()=>{
  const context=new CashbackAssistantContext({} as never);
  for(const suggestedReply of [...prose,"Salvei e ativei o cashback.","Não confirmei que foi salvo."]){
    assert.equal(context.guidedResponse({message:"Explique o funcionamento",suggestedReply,campaign:null,evidence:[]}),null);
  }
});
