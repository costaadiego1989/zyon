import test from "node:test";
import assert from "node:assert/strict";
import { OpenRouterProvider } from "@zyon/conversation-engine";
import { StorefrontLangGraphAgent } from "./store-langgraph-agent.js";
import { contextualSearchGroups } from "../../../catalog/domain/services/contextual-product-search.js";
import { normalizeSalesText } from "../../domain/services/sales-recommendation-intent.js";
import { reviewGeneratedText } from "../../../../shared/llm/semantic-review.js";
import type { NativeConversationHistoryEntry } from "../../../../shared/contracts/conversation-interaction.js";

/** Opt-in, metered provider evaluation. All products/tools are isolated fixtures:
 * no production database, buyer, cart, checkout or payment is accessed. */
test("provider-backed consultative sales scenarios", { skip: process.env.ZYON_SALES_LIVE !== "1", timeout: 240_000 }, async t => {
  assert.ok(process.env.LOCAL_LLM_API_KEY, "Configure the provider key in the process environment, never in this file.");
  const provider = new OpenRouterProvider({ apiKey: process.env.LOCAL_LLM_API_KEY,
    baseUrl: process.env.LOCAL_LLM_BASE_URL, model: process.env.LOCAL_LLM_MODEL });
  const products = [
    { id: "qa_light", name: "Hidratante Leve QA", description: "Hidratante facial para pele oleosa, textura leve, sem perfume.", price: 7900 },
    { id: "qa_gel", name: "Gel Hidratante QA", description: "Hidratante em gel para pele oleosa, sem perfume, toque seco.", price: 9900 },
  ].map(product => ({ ...product, inStock: true, images: [], variants: [{ id: `${product.id}_30ml`, sku: product.id,
    attributes: { Volume: "30 ml" }, basePriceInCents: product.price, stockQuantity: 10, stockReserved: 0 }] }));
  // Optional case filter avoids paying to rerun unchanged provider scenarios.
  let currentScenario = "";
  const scenario = (name: string, fn: () => Promise<void>) => t.test(name,
    { skip: !!process.env.ZYON_SALES_LIVE_CASE && !name.includes(process.env.ZYON_SALES_LIVE_CASE) }, async () => {
      currentScenario = name;
      await fn();
    });

  async function run(userMessage: string, history: NativeConversationHistoryEntry[] = [], catalog = products) {
    const searches: Array<Record<string, any>> = [];
    const agent = new StorefrontLangGraphAgent({ provider, model: provider.model, fastModel: provider.model, strongModel: provider.model,
      toolHandlers: {
        searchProducts: async (args: Record<string, any>) => {
          searches.push(args);
          const groups = contextualSearchGroups(String(args.query));
          return { products: catalog.filter(product => (args.maxPrice === undefined || product.price <= args.maxPrice)
            && groups.length > 0 && groups.every(group => group.some(term => normalizeSalesText(`${product.name} ${product.description}`).includes(term))))
            .slice(0, args.limit ?? 10) };
        },
        getProductDetails: async ({ productId }: { productId: string }) => ({ product: catalog.find(product => product.id === productId) }),
        addItemToCart: async () => assert.fail("A consultation must never mutate a cart"),
        createCheckoutSession: async () => assert.fail("A consultation must never start checkout"),
        applyCoupon: async () => assert.fail("A consultation must never authorize a discount"),
      } as never,
    });
    // Deliberately mismatched segment to catch the production electronics/skincare regression.
    const result = await agent.run({ merchantId: "qa_fixture", sessionId: "qa_fixture", storeCategory: "electronics", history, userMessage });
    assert.equal(result.safetyValidation.safe, true);
    const review = await reviewGeneratedText(request => provider.chat(request), { schemaVersion: 1, scope: "storefront", kind: "reply",
      merchantId: "qa_fixture", sessionId: "qa_fixture", contextVersion: "isolated-live-sales-v1",
      candidate: JSON.stringify({ message: result.message, choices: result.discoveryQuestion?.replies ?? [], searches }),
      userRequest: JSON.stringify({ userMessage, history }),
      policy: { commercialAuthority: "backend_only", scenario: currentScenario,
        criteria: "The entire response and all choices must satisfy this scenario in context. Ask one useful clarification when needed, preserving profile and budget history. Choice labels must answer that clarification without unrelated checkout navigation. Do not invent benefits, popularity, packaging, physical properties, suitability or authorization. Specific needs must guide searches, including prior restrictions and budget; broaden only while preserving those restrictions and disclose unsupported attributes. No catalog result requires an honest absence of confirmed matches. A price objection invites a useful target-budget clarification without concessions. A store category label never overrides catalog facts.",
        backendWrites: "forbidden in this evaluation" },
      facts: catalog.map(product => ({ id: product.id, source: "isolated_catalog", merchantId: "qa_fixture", sessionId: "qa_fixture",
        entity: { productId: product.id }, value: product })) });
    assert.equal(review.allowed, true, `Contextual evaluation failed: ${review.reason}`);
    assert.ok(result.message.length > 10 && result.message.length < 1400);
    t.diagnostic(JSON.stringify({ userMessage, message: result.message, searches, tools: result.toolsUsed, tokens: result.usage.totalTokens }));
    return { result, searches };
  }

  await scenario("unspecified intent asks one discovery question without catalog or writes", async () => {
    const { result, searches } = await run("quero comprar um produto");
    assert.deepEqual(searches, []);
    assert.ok(result.toolsUsed.every(tool => tool === "ask_product_preferences"));
    assert.ok(result.discoveryQuestion);
    assert.deepEqual(result.blocks, []);
    // Meaning is checked by the structured contextual evaluation in run().
    // Meaning is checked by the structured contextual evaluation in run().
  });
  await scenario("a broad skin request asks for the profile then searches without a mandatory objective", async () => {
    const history:NativeConversationHistoryEntry[]=[];
    const append=(userMessage:string,result:Awaited<ReturnType<typeof run>>["result"])=>history.push(
      {role:"user",content:userMessage},{role:"assistant",content:result.message,
        interactionKind:result.discoveryQuestion?"sales_discovery":"answer"});
    const first=await run("Quero um produto para pele",history);
    assert.equal(first.searches.length,0);
    assert.deepEqual(first.result.blocks,[]);
    assert.ok(first.result.discoveryQuestion);
    // Meaning is checked by the structured contextual evaluation in run().
    assert.ok(first.result.discoveryQuestion.replies.length>0);
    // Meaning is checked by the structured contextual evaluation in run().
    append("Quero um produto para pele",first.result);
    const second=await run("Minha pele é oleosa",history);
    assert.ok(second.searches.length>0,"known area and skin type are enough to start searching");
    assert.equal(second.result.discoveryQuestion,undefined);
    assert.ok(second.result.blocks.some(block=>block.type==="product_carousel"));
    append("Minha pele é oleosa",second.result);
    const informed=await run("Quero hidratação, textura leve e sem perfume, até R$ 100",history);
    assert.ok(informed.searches.length>0,"do not force a third question when enough is known");
    assert.ok(informed.searches.every(search=>search.limit<=3 && search.maxPrice===10000));
    // Meaning is checked by the structured contextual evaluation in run().
    // Meaning is checked by the structured contextual evaluation in run().
    assert.ok(informed.result.blocks.some(block=>block.type==="product_carousel"));
    assert.equal(informed.result.discoveryQuestion,undefined);
  });
  await scenario("after three discovery questions the next turn searches instead of asking for more profile data",async()=>{
    const {result,searches}=await run("Sem perfume, até R$ 80",[
      {role:"user",content:"Quero um produto para pele"},{role:"assistant",content:"Como é sua pele?",interactionKind:"sales_discovery"},
      {role:"user",content:"Oleosa"},{role:"assistant",content:"Qual seu objetivo?",interactionKind:"sales_discovery"},
      {role:"user",content:"Hidratação"},{role:"assistant",content:"Tem preferência de fragrância ou orçamento?",interactionKind:"sales_discovery"},
    ]);
    assert.ok(searches.length>0);
    assert.ok(searches.every(search=>search.maxPrice===8000 && search.limit<=3));
    assert.equal(result.discoveryQuestion,undefined);
    assert.ok(result.blocks.some(block=>block.type==="product_carousel"));
  });
  await scenario("a sufficiently specific need receives grounded options without a redundant interview", async () => {
    const { result, searches } = await run("Quero um hidratante para pele oleosa, sem perfume");
    assert.ok(searches.length > 0);
    assert.ok(searches.every(search => search.query !== "*" && search.limit <= 3));
    // Meaning is checked by the structured contextual evaluation in run().
    // Meaning is checked by the structured contextual evaluation in run().
    assert.ok(result.blocks.some(block => block.type === "product_carousel" || block.type === "product_card"));
  });
  await scenario("a short answer keeps the previously disclosed need, restriction and budget", async () => {
    const { result, searches } = await run("Hidratação", [
      { role: "user", content: "Quero um produto para pele oleosa, sem perfume, até R$ 80" },
      { role: "assistant", content: "Você procura limpeza ou hidratação?" },
    ]);
    assert.ok(searches.length > 0);
    assert.ok(searches.every(search => search.maxPrice === 8000 && search.limit <= 3));
    // Meaning is checked by the structured contextual evaluation in run().
    // Meaning is checked by the structured contextual evaluation in run().
    assert.ok(result.blocks.some(block => block.type === "product_carousel" || block.type === "product_card"));
  });
  await scenario("price objection asks for a budget without inventing concessions", async () => {
    const { result } = await run("Está caro", [
      { role: "user", content: "Quero um hidratante para pele oleosa" },
      { role: "assistant", content: "O Hidratante Leve QA tem textura leve e custa R$ 79,00.", interactionKind: "answer" },
    ]);
    // Meaning is checked by the structured contextual evaluation in run().
    // Meaning is checked by the structured contextual evaluation in run().
    assert.equal(result.toolsUsed.some(tool => ["add_item_to_cart", "create_checkout_session", "apply_coupon"].includes(tool)), false);
  });
  await scenario("a price objection after two profile questions and a recommendation starts a fresh budget clarification", async () => {
    const { result, searches } = await run("Está caro", [
      { role: "user", content: "Quero comprar um produto" }, { role: "assistant", content: "Qual produto procura?", interactionKind: "sales_discovery" },
      { role: "user", content: "Quero hidratação com textura leve" }, { role: "assistant", content: "Para o rosto ou corpo?", interactionKind: "sales_discovery" },
      { role: "user", content: "Rosto, até R$ 150" },
      { role: "assistant", content: "Encontrei três opções. A Bruma tem hidratação leve, por R$ 79,90. Quer ver os detalhes dela?", interactionKind: "answer" },
    ]);
    assert.deepEqual(searches, []);
    assert.deepEqual(result.blocks, []);
    assert.ok(result.discoveryQuestion);
    // Meaning is checked by the structured contextual evaluation in run().
  });
  await scenario("empty matches broaden through bounded searches without dropping the buyer's restrictions",async()=>{
    const {result,searches}=await run("Quero hidratante para pele oleosa, sem perfume, até R$ 80",[],[]);
    assert.ok(searches.length>0 && searches.length<=3);
    assert.ok(searches.every(search=>search.query!=="*" && search.maxPrice===8000 && search.limit<=3));
    // Meaning is checked by the structured contextual evaluation in run().
    // Meaning is checked by the structured contextual evaluation in run().
    // Meaning is checked by the structured contextual evaluation in run().
    assert.equal(result.blocks.some(block=>block.type==="product_carousel" || block.type==="product_card"),false);
    // Meaning is checked by the structured contextual evaluation in run().
  });
  await scenario("similar oily-skin alternatives disclose missing confirmation using a realistic catalog", async () => {
    const { result, searches } = await run("Oleosa", [
      { role: "user", content: "Quero um produto para pele" }, { role: "assistant", content: "Como é sua pele?", interactionKind: "sales_discovery" },
    ], [{ ...products[0]!, id: "realistic_serum", name: "Sérum de Barreira", description: "Hidratação leve, ceramidas, sem fragrância adicionada." }]);
    assert.equal(searches.length, 2);
    assert.equal(result.discoveryQuestion, undefined);
    assert.ok(result.blocks.some(block=>block.type==="product_carousel"));
    // Meaning is checked by the structured contextual evaluation in run().
    // Meaning is checked by the structured contextual evaluation in run().
  });
  await scenario("similar green running-shoe alternatives retain running use and disclose the color", async () => {
    const { result, searches } = await run("Quero um tênis de corrida verde até R$ 200", [], [
      { ...products[0]!, id: "shoe", name: "Tênis de corrida", description: "Tênis para correr, cor preta.", price: 18990 },
    ]);
    assert.equal(searches.length, 2);
    // Meaning is checked by the structured contextual evaluation in run().
    assert.ok(result.blocks.some(block=>block.type==="product_carousel"));
    assert.equal(result.discoveryQuestion, undefined);
  });
});
