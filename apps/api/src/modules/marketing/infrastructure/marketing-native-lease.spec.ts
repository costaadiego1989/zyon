import test from "node:test";
import assert from "node:assert/strict";
import { HandleMetaConversationUseCase } from "../../whatsapp-channel/application/use-cases/handle-meta-conversation.use-case.js";

for (const surface of ["opening", "opt-out", "ui"] as const) {
  for (const expiresAt of surface === "ui" ? ["send-wrapper"] as const : ["inbound", "send-wrapper"] as const) {
    test(`release native ${surface} never dispatches after lease loss during ${expiresAt}`, async () => {
      let owned = true;
      let providerCalls = 0;
      const state = { version: 1, conversationId: "conversation", stage: "store", history: [], revision: "", page: 0, previousViews: [] };
      const claim = { id: "inbox", eventId: "event", merchantId: "store", leaseToken: "lease",
        ...(surface === "ui" ? {responseState:{phase:"prepared",state,sessionId:"session",sessionApplied:true,marketingConversationId:"crm",
          presentation:{messages:[{type:"text",text:{body:"Resposta da loja"}}]},sent:[]}} : {}) };
      const beforeProvider = async (deliver: () => Promise<unknown>) => {
        if (expiresAt === "send-wrapper") owned = false;
        await deliver();
        return true;
      };
      const marketing = {
        enabled: async () => true, history: async () => [],
        inbound: async () => {
          if (expiresAt === "inbound") owned = false;
          return {conversationId:"crm",contactId:"contact",human:false,openingRequired:surface === "opening",
            optedOut:surface === "opt-out",originalQuestion:"Vocês vendem meias?",responseKey:"event"};
        },
        opening: async (_merchant:string,_conversation:string,deliver:()=>Promise<unknown>) => beforeProvider(deliver),
        aiReply: async (_merchant:string,_conversation:string,_key:string,_text:string,deliver:()=>Promise<unknown>) => beforeProvider(deliver),
      };
      const provider = async () => {providerCalls++;return {status:"accepted",messageId:"provider-id"};};
      const flow = new HandleMetaConversationUseCase({respondStore:async()=>({state,agentMessage:"OK",blocks:[],quickReplies:[]})} as never,
        {update:async()=>{}} as never,{saveResponse:async()=>owned} as never,
        {sendUi:async()=>{providerCalls++;return {status:"sent",messageId:"provider-id"};}} as never,
        undefined,undefined,undefined,undefined,marketing as never,{sendOpening:provider,sendFreeform:provider} as never);
      await assert.rejects(flow.execute({merchantId:"store",provider:"META_CLOUD",deviceId:"META_CLOUD:config",fromNumber:"5511000000001",
        body:"Vocês vendem meias?",timestamp:Date.now(),inboxClaim:claim} as never,
        {whatsappSession:{id:"session",conversationState:state},buyerData:{}} as never),/lease_lost/);
      assert.equal(providerCalls,0,"a stale inbox owner must never invoke any native provider transport");
    });
  }
}

for (const outcome of ["failed", "unknown", "exception", "accepted"] as const) {
  test("service is sent once before optional consent with result " + outcome, async () => {
    const calls: string[] = [];
    let saved: any;
    const state = { version: 1, conversationId: "conversation", stage: "store", history: [], revision: "", page: 0, previousViews: [] };
    const question = "Gostaria de comprar um produto";
    const marketing = {
      enabled: async () => true, history: async () => [], commerce: async () => {},
      inbound: async () => ({ conversationId: "crm", openingRequired: true, originalQuestion: question, responseKey: "event" }),
      aiReply: async (...args: any[]) => { await args[4](); return true; },
      opening: async (...args: any[]) => { await args[2](); return true; },
    };
    const flow = new HandleMetaConversationUseCase({
      respondStore: async (input: any) => {
        assert.equal(input.message, question);
        return { state, agentMessage: "Qual produto?", blocks: [], quickReplies: [] };
      },
    } as never, { update: async () => {} } as never,
    { saveResponse: async (_: unknown, value: unknown) => { saved = structuredClone(value); return true; } } as never,
    { sendUi: async () => { calls.push("service"); return { status: "sent", messageId: "accepted" }; } } as never,
    undefined, undefined, undefined, undefined, marketing as never,
    { sendOpening: async () => {
      calls.push("consent");
      if (outcome === "exception") throw new Error("unavailable");
      return { status: outcome };
    } } as never);
    for (let attempt = 0; attempt < 2; attempt++) {
      await flow.execute({ merchantId: "store", provider: "META_CLOUD", deviceId: "META_CLOUD:config", fromNumber: "5511000000001",
        body: question, timestamp: Date.now(), inboxClaim: { id: "inbox", eventId: "event", responseState: saved } } as never,
        { whatsappSession: { id: "session", conversationState: state }, buyerData: {} } as never);
    }
    assert.equal(saved.phase, "complete");
    assert.equal(saved.sent[0].messageId, "accepted");
    assert.equal(calls[0], "service");
    assert.equal(calls.at(-1), "consent");
    assert.equal(calls.length, saved.sent.length + 1);
  });
}
