import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { RECOVERY_FLOW_NAME, recoveryCartFlowJson, recoveryFlowHash } from "../../../../shared/whatsapp/recovery-cart-flow.js";
import { encryptPii } from "../../../../shared/crypto/pii-cipher.service.js";
import { RecoveryMessageJournal } from "../../../cart-recovery/infrastructure/recovery-message-journal.js";
import { RecoveryVersionResolver } from "../../../cart-recovery/application/services/recovery-version-resolver.js";
import { SendWhatsAppMessageUseCase } from "../../application/use-cases/send-whatsapp-message.use-case.js";
import { flowComponents, flowReview, matchesFlow, recoveryFlowModel } from "../../domain/recovery-cart-flow.js";
import { prepareRecoveryWhatsApp, RECOVERY_TEMPLATE_DEFAULTS } from "../../domain/recovery-template-content.js";
import { MetaCloudTemplateAdapter } from "./meta-cloud-template.adapter.js";
import { WhatsAppTemplateSenderAdapter } from "./whatsapp-template-sender.adapter.js";
import { authorizedCartReply, boundCart } from "./recovery-cart-binding.js";

const base = "zyon_cart_test", id = "123456789", account = "987654321", flowId = "123123123";
const body = RECOVERY_TEMPLATE_DEFAULTS.whatsapp.body;
const {metaBody,variableMap,sampleVariables} = prepareRecoveryWhatsApp(body);
const model = recoveryFlowModel(base,metaBody,"3",flowId,false)!;
const mobile = "5511999991111", resume = "https://wa.me/5511999992222?text=Ver+carrinho";

function data() {
  const scoped = (result: unknown) => ({findFirst: async ({where}: any) => {
    assert.equal(where.merchantId,"shop");
    return result;
  }});
  return { recoveryMessage:scoped(null), whatsAppNativeAsset:scoped({providerId:flowId}),
    recoveryAttempt:scoped({sessionId:"checkout"}), recoveryFollowUp:scoped({sessionId:"checkout"}),
    checkoutSession:scoped({conversationId:"conversation",cart:{cart_ref:"conversation",currency:"BRL",
      items:[{name:"Camisa",price:12,variantId:"shirt",quantity:2}]}}),
    paymentIntent:scoped(null),completedOrder:scoped(null),productVariant:{findMany:async()=>[]},
    whatsAppSession:{findFirst:async({where}:any)=>{
      assert.deepEqual(where,{merchantId:"shop",buyerPhone:mobile,deviceId:"META_CLOUD:cfg",status:"active",...(where.id?{id:"current"}:{})});
      return {checkoutSessionId:"checkout",conversationState:{conversationId:"conversation"}};
    }},
  } as any;
}

test("native review includes no URL and cannot submit a price or authorize a sale",()=>{
  assert.equal(recoveryFlowHash().length,64);
  const screen = recoveryCartFlowJson().screens[0];
  assert.deepEqual(screen.layout.children.at(-1)?.["on-click-action"],{name:"complete",payload:{action:"review_cart"}});
  const photo = recoveryFlowModel(base,metaBody,"3",flowId,true)!;
  const review = flowReview(photo,sampleVariables,"handle");
  assert(!JSON.stringify(review).includes("https://"));
  assert(matchesFlow({...review,status:"APPROVED"},photo));
  const changed = structuredClone(review);
  changed.components[2].buttons![0].flow_id="987";
  assert(!matchesFlow({...changed,status:"APPROVED"},photo));
  const button = {...photo,summary:"Camisa",subtotal:"R$ 24,00",mediaId:"123",token:"rc1:"+randomUUID()};
  const parts = flowComponents(button,{"1":"Ana","2":"Loja","3":resume})!;
  assert.equal(parts[0].type,"header");
  assert.equal(parts.at(-1)?.sub_type,"flow");
  assert(!JSON.stringify(parts).includes("wa.me"));
  assert(!flowComponents({...button,token:"bad"},sampleVariables));
  assert(!recoveryFlowModel(base,"Acesse o link abaixo\n{{1}}","1",flowId,false));
  assert.equal(recoveryFlowModel(base,"Olá {{1}}\n{{2}}\nEquipe {{3}}","2",flowId,false)?.text,
    "Olá {{1}}\nToque em *Ver carrinho* para conferir os itens.\nEquipe {{2}}");
});

test("Meta reads back numeric Flow IDs and NAVIGATE without changing the approved identity",()=>{
  for(const image of [false,true]){
    const exact=recoveryFlowModel(base,metaBody,"3","1234567890123456",image)!;
    const review=flowReview(exact,sampleVariables,image?"handle":undefined);
    const button={type:"FLOW",text:"Ver carrinho",flow_id:1234567890123456,flow_action:"NAVIGATE",navigate_screen:"FIRST_ENTRY_SCREEN"};
    const result=(change:Record<string,unknown>={})=>({...review,status:"APPROVED",components:[
      ...review.components.slice(0,-1),{type:"BUTTONS",buttons:[{...button,...change}]},
    ]});
    assert(matchesFlow(result(),exact));
    assert(matchesFlow(result({flow_id:exact.flowId}),exact));
    for(const change of [{flow_id:1234567890123455},{flow_id:"0"+exact.flowId},{flow_id:1.5},
        {flow_action:"DATA_EXCHANGE"},{navigate_screen:"OTHER"},{text:"Ir ao site"}]){
      assert(!matchesFlow(result(change),exact));
    }
    assert(!matchesFlow(result({flow_id:9007199254740992}),{...exact,flowId:"9007199254740992"}));
    assert(!matchesFlow({...result(),status:"PENDING"},exact));
  }
});

for (const scenario of ["first","24h","72h","pending","storefront","different account","changed text","provider unknown","consent revoked","already paid during approval","already sent","no photo"]) {
  test("recovery button " + scenario, async t=>{
    const old = process.env.WHATSAPP_RECOVERY_FLOW_MERCHANT_IDS;
    process.env.WHATSAPP_RECOVERY_FLOW_MERCHANT_IDS="shop";
    t.after(()=>{if(old===undefined)delete process.env.WHATSAPP_RECOVERY_FLOW_MERCHANT_IDS;else process.env.WHATSAPP_RECOVERY_FLOW_MERCHANT_IDS=old;});
    const configs:any={findByMerchantId:async()=>({id:"cfg",merchantId:"shop",provider:"META_CLOUD",status:"ACTIVE",enabled:true,
      whatsappNumber:"+5511999992222",credentials:{wabaId:id,phoneNumberId:account,accessToken:"fixture"}})};
    const template={id:"revision",merchantId:"shop",type:"cart_recovery",channel:"whatsapp",isActive:true,body,metaTemplateBody:metaBody,
      metaRevision:2,metaLanguage:"pt_BR",metaCategory:"MARKETING",metaVariableMap:variableMap,metaWabaId:id,metaStatus:"approved",twilioContentSid:base};
    const repo:any={findByMerchantAndType:async()=>template};
    const db=data(), journalId=randomUUID();
    if(scenario==="already paid during approval"){
      let reads=0;
      db.completedOrder.findFirst=async()=>++reads>1?{id:"paid"}:null;
    }
    if(scenario==="already sent")db.recoveryMessage.findFirst=async()=>({channel:"whatsapp_template",status:"accepted"});
    const adapter=new MetaCloudTemplateAdapter(configs,db);
    const resolver=new RecoveryVersionResolver({steps:{stepHistory:async()=>({versions:[],selections:[]})}} as any,repo,adapter);
    const sender=new WhatsAppTemplateSenderAdapter(configs,repo,adapter,resolver);
    const posts:any[]=[];let history:any;let count=0;
    t.mock.method(RecoveryMessageJournal.prototype,"prepare",async (_m:string,_i:string,_c:string,snapshot:any)=>{history=snapshot;return journalId;});
    t.mock.method(RecoveryMessageJournal.prototype,"complete",async()=>{});
    const original=globalThis.fetch;
    t.after(()=>{globalThis.fetch=original;});
    globalThis.fetch=async (url,init)=>{
      if(String(url).includes("/message_templates")){
        const review=flowReview(model,sampleVariables);
        if(scenario==="changed text")review.components[0].text="different";
        return Response.json({data:[{name:base,language:"pt_BR",category:"MARKETING",status:"APPROVED",components:[{type:"BODY",text:metaBody}]},
          {...review,status:scenario==="pending"?"PENDING":"APPROVED"},
          ...(scenario==="no photo"?[{...flowReview(recoveryFlowModel(base,metaBody,"3",flowId,true)!,sampleVariables,"h"),status:"APPROVED"}]:[])]});
      }
      if(String(url).includes("/"+flowId+"?"))return Response.json({id:scenario==="different account"?"99":flowId,status:"PUBLISHED",name:RECOVERY_FLOW_NAME});
      assert.match(String(url),/\/messages$/);
      posts.push(JSON.parse(String(init?.body)));
      if(scenario==="provider unknown")throw Error("transport");
      return Response.json({messages:[{id:"wamid.fixture"}]});
    };
    const link=scenario==="storefront"?"https://shop.test/resume":resume;
    const result=await new SendWhatsAppMessageUseCase(repo,sender,undefined,undefined,configs,db,resolver).execute({
      merchantId:"shop",correlationId:"attempt",recoveryStep:scenario==="24h"?1:scenario==="72h"?2:0,type:"cart_recovery",toPhone:"+"+mobile,
      variables:{buyerName:"Ana",storeName:"Loja",link},assertDispatchAuthorized:async()=>{if(++count>=2&&scenario==="consent revoked")throw Error("revoked");},
    });
    if(["consent revoked","already paid during approval","already sent"].includes(scenario)){assert.equal(posts.length,0);assert.equal(result.status,"skipped");return;}
    assert.equal(posts.length,1);
    const sent=posts[0].template;
    assert.equal(history.template,sent.name);
    if(["pending","storefront","different account","changed text"].includes(scenario)){
      assert.equal(sent.name,base);assert(JSON.stringify(sent).includes(link));return;
    }
    assert.equal(sent.name,model.name);
    assert.equal(result.status,scenario==="provider unknown"?"uncertain":"sent");
    assert(!JSON.stringify(sent).includes("wa.me"));
    assert.match(history.body,/\[Ver carrinho\]/);
    const action=sent.components.at(-1).parameters[0].action;
    assert.equal(action.flow_token,"rc1:"+journalId);
    assert.match(action.flow_action_data.items,/2× Camisa/);
    assert.match(action.flow_action_data.subtotal,/24,00/);
  });
}

test("signed completion must match account, store, cart, recipient and an unpaid checkout",async t=>{
  const db=data(), token="rc1:"+randomUUID();
  const reply={flow_token:token,action:"review_cart"};
  const input={merchantId:"shop",deviceId:"META_CLOUD:cfg",fromNumber:mobile,providerTimestampVerified:true,
    authenticatedAccount:{provider:"META_CLOUD",accountId:account},flowResponse:reply};
  const claim:any={merchantId:"shop",configId:"cfg",deviceId:input.deviceId,kind:"message",leaseToken:"leased",payload:input};
  const old=process.env.AACP_PII_ENC_KEY;
  process.env.AACP_PII_ENC_KEY=Buffer.alloc(32,71).toString("hex");
  t.after(()=>{if(old===undefined)delete process.env.AACP_PII_ENC_KEY;else process.env.AACP_PII_ENC_KEY=old;});
  const snapshot=encryptPii(JSON.stringify({providerAccountId:account,recipient:"+"+mobile,step:0,template:model.name}));
  db.recoveryMessage.findFirst=async({where}:any)=>{
    assert.equal(where.merchantId,"shop");assert.equal(where.configId,"cfg");assert.equal(where.id,token.slice(4));
    assert(where.createdAt.gte instanceof Date);return {snapshot,providerMessageId:"wamid.test",correlationId:"attempt"};
  };
  const check=()=>authorizedCartReply(db,claim,token,mobile,"current","conversation");
  assert(await check());
  assert(!await authorizedCartReply(db,claim,token,mobile,"current","other"));
  assert(!await authorizedCartReply(db,claim,token,mobile+"9","current","conversation"));
  assert(!await authorizedCartReply(db,{...claim,merchantId:"wrong"},token,mobile,"current","conversation"));
  input.authenticatedAccount.accountId="wrong";assert(!await check());input.authenticatedAccount.accountId=account;
  db.paymentIntent.findFirst=async()=>({id:"paid"});assert(!await check());
  db.paymentIntent.findFirst=async()=>null;
  db.whatsAppSession.findFirst=async()=>({checkoutSessionId:"different",conversationState:{conversationId:"conversation"}});
  assert(!await boundCart(db,"shop","cfg","+"+mobile,"attempt",0));
});
