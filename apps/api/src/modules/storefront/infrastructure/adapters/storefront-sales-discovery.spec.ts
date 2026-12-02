import test from "node:test";
import assert from "node:assert/strict";
import { StorefrontConversationAdapter } from "./storefront-conversation.adapter.js";

function adapterFixture(cartRepo: unknown = {}, productRepo: unknown = {}) {
  // Constructor wiring requires a key, but this projection test never calls a
  // provider: prepare() returns a unit-only allowed turn whose run() is replaced
  // below. This fixture does not prove semantic scope or paid classification.
  // Restore the process environment at once.
  const previous = process.env.LOCAL_LLM_API_KEY;
  process.env.LOCAL_LLM_API_KEY = "qa-unused-provider-credential";
  try {
    return new StorefrontConversationAdapter({} as never,productRepo as never,{} as never,cartRepo as never,{} as never,{} as never);
  } finally {
    if (previous === undefined) delete process.env.LOCAL_LLM_API_KEY;
    else process.env.LOCAL_LLM_API_KEY = previous;
  }
}

test("expanded discovery adapter emits an event only for the actual projected discovery question", async () => {
  for (const question of ["Qual sabor prefere?", "Informe a preferência.", "Encontrei estas opções. Qual sabor prefere?"]) {
    const adapter = adapterFixture({ getOrCreate: async () => ({ items: [], total: 0 }) });
    (adapter as any).agent = { prepare: async () => ({ allowed: true, run: async () => ({ message: question, blocks: [],
      toolsUsed: ["ask_product_preferences"], discoveryQuestion: { question, replies: ["Uma opção", "Outra opção"] },
      routing: { source: "structured", intent: "PRODUCT_SEARCH", needsProductDiscovery: false } }) }) };
    const result = await adapter.reply({ merchantId: "qa", sessionId: "session", userMessage: "Quero um produto para pele", history: [], storeCategory: "others" });
    assert.equal(result.message, question); assert.equal(result.interactionKind, "sales_discovery");
  }
  const adapter = adapterFixture();
  (adapter as any).agent = { prepare: async () => ({ allowed: true, run: async () => ({ message: "Confira os detalhes.", blocks: [],
    toolsUsed: [], discoveryQuestion: { question: "Uma pergunta descartada", replies: [] },
    routing: { source: "structured", intent: "COMPLEX_QUESTION", needsProductDiscovery: false } }) }) };
  const answer = await adapter.reply({ merchantId: "qa", sessionId: "session", userMessage: "Sobre o produto", history: [], storeCategory: "others" });
  assert.equal(answer.interactionKind, undefined);
});

test("the storefront adapter projects discovery choices, even with a populated cart and custom action defaults",async()=>{
  const adapter=adapterFixture({getOrCreate:async()=>({items:[{variantId:"old",name:"Anterior",quantity:1}],total:100})});
  const discoveryQuestion={question:"Como você descreveria sua pele?",replies:["Oleosa","Seca","Mista","Não sei"]};
  (adapter as any).agent={prepare:async()=>({allowed:true,run:async()=>({message:discoveryQuestion.question,blocks:[],toolsUsed:["ask_product_preferences"],discoveryQuestion,cartId:"cart",
    routing:{source:"structured",intent:"PRODUCT_SEARCH",needsProductDiscovery:false}})})};
  const result=await adapter.reply({merchantId:"qa",sessionId:"session",cartId:"cart",userMessage:"Quero um produto para pele",history:[],
    oneBuyClick:{enabled:true,status:"idle",shippingPreference:"cheapest",paymentPreference:"pix"},
    storeCategory:"electronics",storeSettings:{quick_replies:{stages:[{stage:"welcome",replies:["Ver Carrinho","Finalizar Compra"]}],fallback:["Ofertas"]}}});
  assert.equal(result.message,discoveryQuestion.question);
  assert.deepEqual(result.blocks,[]);
  assert.deepEqual(result.suggestedNext,discoveryQuestion.replies);
  assert.equal(result.cartId,"cart");
});

test("a plain-text open question returns no unrelated configured buttons",async()=>{
  const adapter=adapterFixture();
  (adapter as any).agent={prepare:async()=>({allowed:true,run:async()=>({message:"Qual faixa de valor fica confortável?",blocks:[],toolsUsed:[],
    routing:{source:"structured",intent:"PRODUCT_SEARCH",needsProductDiscovery:false}})})};
  const result=await adapter.reply({merchantId:"qa",sessionId:"session",userMessage:"Está caro",history:[],storeCategory:"others"});
  assert.deepEqual(result.suggestedNext,[]);
  assert.deepEqual(result.blocks,[]);
});

test("application browsing buttons after skin alternatives bypass classification, generation and cart writes", async () => {
  let searches = 0;
  let providerCalls = 0;
  let cartCalls = 0;
  let preparations = 0;
  const adapter = adapterFixture({ getOrCreate: async () => { cartCalls++; assert.fail("navigation cannot touch checkout/cart"); } },
    { search: async () => { searches++; assert.fail("navigation cannot repeat the carousel"); } });
  (adapter as any).agent = { prepare: async () => { preparations++; return { allowed: true,
    run: async () => { providerCalls++; assert.fail("no generation call for a browsing prompt after the scope gate"); } }; } };
  const history: Array<{ role: "user" | "assistant"; content: string }> = [
    { role: "user", content: "Quero um produto para pele" }, { role: "assistant", content: "Como é sua pele?" },
    { role: "user", content: "Oleosa" },
    { role: "assistant", content: "Não encontrei exatamente, mas estas opções relacionadas valem a pena conhecer." },
  ];
  for (const userMessage of ["Selecionar Produto", "Filtrar Produtos", "Selecionar Produto"]) {
    const result = await adapter.reply({ merchantId: "qa", sessionId: "session", cartId: "cart", userMessage,
      history: [...history, { role: "user", content: userMessage }], storeCategory: "electronics",
      oneBuyClick: { enabled: true, status: "idle", shippingPreference: "cheapest", paymentPreference: "pix" },
      storeSettings: { quick_replies: { stages: [{ stage: "browsing", replies: ["Selecionar Produto", "Filtrar Produtos"] }], fallback: ["Finalizar Compra"] } } });
    assert.match(result.message, /qual/i);
    assert.doesNotMatch(result.message, /não encontrei|pele oleosa/i);
    assert.deepEqual(result.blocks, []);
    assert.deepEqual(result.suggestedNext, []);
    history.push({ role: "user", content: userMessage }, { role: "assistant", content: result.message });
  }
  assert.equal(searches, 0);
  assert.equal(providerCalls, 0);
  assert.equal(cartCalls, 0);
  assert.equal(preparations, 0, "complete application navigation labels have no semantic ambiguity; prose remains gated");
});
