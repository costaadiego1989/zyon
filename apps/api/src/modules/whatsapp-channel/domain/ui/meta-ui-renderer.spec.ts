import test from "node:test";
import assert from "node:assert/strict";
import { buildMetaUiView, presentMetaUi, formatMetaText, formatMetaConversation, formatMetaSpeech, withMetaCartNavigation, metaWelcomeMessage } from "./meta-ui-renderer.js";
import type { WhatsAppStructuredResponse } from "./meta-ui.types.js";

const response = (overrides: Partial<WhatsAppStructuredResponse> = {}): WhatsAppStructuredResponse => ({ agentMessage: "Como posso ajudar?", merchantName: "Loja Exemplo", quickReplies: [], blocks: [], state: { version: 1, conversationId: "conversation", stage: "store", history: [], revision: "turn", page: 0, previousViews: [] }, ...overrides });
const native = (presentation: ReturnType<typeof presentMetaUi>) => presentation.messages.filter(m => m.type === "interactive").map(m => m.type === "interactive" ? m.interactive as any : null);

test("native add reply button resolves to the admitted variant and preserves numbered selections", () => {
  const view = buildMetaUiView(response({ blocks: [{ type: "product_card", data: { id: "p", name: "Mouse", price: 7990,
    variants: [{ id: "white", stock: 3 }] } }] as any }));
  const shown = presentMetaUi(view, "fresh");
  const button = native(shown).find(m => m.type === "button" && m.action.buttons.some((b: any) => b.reply.title === "🛒 Adicionar"));
  const id = button.action.buttons[0].reply.id;
  assert.deepEqual(shown.selections[id], { kind: "tool", tool: "add_item_to_cart", args: { variantId: "white", quantity: 1,
    selectedOptionItemIds: [], selectedServiceSlotId: undefined } });
  const fallback = presentMetaUi(view, "fresh", 0, { native: false });
  assert.equal(native(fallback).length, 0);assert.deepEqual(shown.numericSelections, fallback.numericSelections);
  assert.notEqual(id, native(presentMetaUi(view, "next"))[0].action.buttons[0].reply.id);
  view.choices = view.choices.filter(c => !(c.action.kind === "tool" && c.action.tool === "add_item_to_cart"));
  assert.ok(!native(presentMetaUi(view, "stale")).some(m => m.type === "button" && m.action.buttons.some((b: any) => b.reply.title === "🛒 Adicionar")));
});

test("unselected variants, unavailable stock, required options and missing service slots never expose the add button", () => {
  const base = { id: "p", name: "Produto", price: 1000, variants: [{ id: "v", stock: 2 }] };
  for (const data of [
    { ...base, variants: [{ id: "v", stock: 2 }, { id: "other", stock: 2 }] },
    { ...base, inStock: false }, { ...base, variants: [{ id: "v", stock: 0 }] },
    { ...base, optionGroups: [{ id: "g", name: "Tamanho", required: true, items: [{ id: "option", name: "Grande" }] }] },
    { ...base, serviceSchedule: { slots: [] } },
  ]) {
    const view = buildMetaUiView(response({ blocks: [{ type: "product_card", data }] as any }));
    assert.equal(view.primaryAction, undefined);
  }
});

test("comparison shows an unbroken narrow table and only product navigation", () => {
  const shown = presentMetaUi(withMetaCartNavigation(buildMetaUiView(response({ blocks: [{ type: "product_comparison", data: { products: [
    { id: "p1", name: "Mouse", price: 7990, description: "Conexão sem fio", attributes: {}, inStock: true },
    { id: "p2", name: "Teclado", price: 6990, description: "Conexão USB", attributes: {}, inStock: true },
  ] } }] as any })), true), "compare");
  const table = shown.messages.find(m => m.type === "text" && m.text.body.includes("```"));
  assert.ok(table?.type === "text" && table.text.body.includes("Preço") && table.text.body.includes("79,90"));
  assert.deepEqual(shown.numericSelections.map(a => a.kind === "tool" ? a.tool : a.kind), ["get_product_details", "get_product_details", "message"]);
});

test("legacy catalog names stay readable and complete without a redundant back row", () => {
  const products = [
    { id: "repair", name: "Núcleo — Creme Reparador", price: 10990 },
    { id: "mist", name: "Núcleo — Bruma de Hidratação", price: 9990 },
    { id: "long", name: "Creme reparador facial de hidratação intensa com ingredientes publicados pela loja e embalagem econômica de 500 ml", price: 12000 },
    ...Array.from({ length: 11 }, (_, index) => ({ id: `other-${index}`, name: `Produto ${index}`, price: 5000 })),
  ];
  const view = withMetaCartNavigation(buildMetaUiView(response({ blocks: [{ type: "product_carousel", data: { products } }] as any })), true);
  view.catalogCards = undefined; // Persisted menus created before product cards.
  const selected = new Set<string>();
  const first = presentMetaUi(view, "catalog-readable", 0, { canGoBack: true });
  for (let page = 0; page < first.totalPages; page++) {
    const shown = presentMetaUi(view, "catalog-readable", page, { canGoBack: true });
    const rows = native(shown).at(-1).action.sections[0].rows;
    assert(rows.length <= 10);
    assert(!shown.numericSelections.some(action => action.kind === "back"));
    for (const [index, row] of rows.entries()) {
      assert.deepEqual(shown.selections[row.id], shown.numericSelections[index]);
      assert(Array.from(row.title).length <= 24);
      assert(Array.from(row.description || "").length <= 72);
      const action = shown.selections[row.id];
      if (action.kind !== "tool" || action.tool !== "get_product_details") continue;
      selected.add(String(action.args.productId));
      assert(!/^\d+\./.test(row.title));
      if (action.args.productId === "repair") assert.equal(row.title, "Núcleo — Creme Reparador");
      if (action.args.productId === "mist") {
        assert.equal(row.title, "Bruma de Hidratação");
        assert.equal(row.description, "Núcleo — Bruma de Hidratação · R$\u00a099,90");
      }
      if (action.args.productId === "long") {
        assert.equal(row.title, "Creme reparador facial");
        assert(shown.messages.some(message => {
          const body = message.type === "text" ? message.text.body : message.type === "interactive" ? String((message.interactive.body as any)?.text ?? "") : "";
          return body.includes(products[2].name) && body.includes("120,00");
        }));
      }
    }
  }
  assert.deepEqual([...selected].sort(), products.map(product => product.id).sort());
  const fallback = presentMetaUi(view, "fallback", 0, { native: false, canGoBack: true });
  assert(fallback.messages.some(message => message.type === "text" && message.text.body.includes("Núcleo — Bruma de Hidratação")));
  assert(!fallback.numericSelections.some(action => action.kind === "back"));
});

test("a long published brand name without a product suffix retains a nonblank native title", () => {
  const name = "Laboratório de Cosméticos Profissional — ";
  const view = buildMetaUiView(response({ blocks: [{ type: "product_carousel", data: { products: [{ id: "brand-only", name, price: 7319 }] } }] as any }));
  view.catalogCards = undefined;
  const shown = presentMetaUi(view, "brand-suffix");
  const row = native(shown).at(-1).action.sections[0].rows[0];
  assert.equal(row.title, "Laboratório de");
  assert.equal(row.description, `${name} · R$\u00a073,19`);
  assert.deepEqual(shown.selections[row.id], { kind: "tool", tool: "get_product_details", args: { productId: "brand-only" } });
});

test("product row shortening respects Unicode and detail navigation uses the main menu", () => {
  const name = "🧴 Hidratação diária intensiva com proteção";
  const view = buildMetaUiView(response({ blocks: [{ type: "product_carousel", data: { products: [{ id: "unicode", name, price: 1000 }] } }] as any }));
  view.catalogCards = undefined;
  const rows = native(presentMetaUi(view, "unicode")).at(-1).action.sections[0].rows;
  assert.equal(rows[0].title, "🧴 Hidratação diária");
  assert(rows[0].description.includes(name));
  const details = buildMetaUiView(response({ blocks: [{ type: "product_card", data: { id: "p", name: "Produto", variants: [] } }] as any }));
  const actions = presentMetaUi(details, "detail", 0, { canGoBack: true }).numericSelections;
  assert(!actions.some(action => action.kind === "back"));
  assert(actions.some(action => action.kind === "message" && action.message === "/atalhos"));
});

test("malformed or stale post-cart blocks never render offer controls without a matching pending offer ID", () => {
  for (const [postCartOffer, data] of [
    [undefined, {}],
    [undefined, { offerId: "stale" }],
    [{ status: "pending" }, {}],
    [{ id: "", status: "pending" }, { offerId: "" }],
    [{ id: "current", status: "pending" }, {}],
    [{ id: "current", status: "pending" }, { offerId: "stale" }],
    [{ id: "current", status: "declined" }, { offerId: "current" }],
  ] as const) {
    const input = response({ blocks: [{ type: "post_cart_offer", data }] as any });
    input.state.postCartOffer = postCartOffer as any;
    let view: ReturnType<typeof buildMetaUiView> | undefined;
    assert.doesNotThrow(() => { view = buildMetaUiView(input); });
    assert.equal(view!.choices.some(c => c.action.kind === "tool" && c.action.tool.includes("cross_sell_offer")), false);
  }
});

test("assistant prose has a robot identity and contextual emphasis without changing a payment payload", () => {
 const prose=formatMetaSpeech("*Descrição*\nPublicado pela loja.\n\n*Confirme sua conta*\nInforme o código recebido.");
 assert.match(prose,/^🤖 📝 \*Descrição\*/);assert.match(prose,/🔐 \*Confirme sua conta\*/);
 assert.equal(formatMetaSpeech(prose),prose);
 const pix="000201"+"1234567890".repeat(30);assert.equal(formatMetaSpeech(pix),pix);
});

test("welcome presents its animation before the combined greeting and controls", () => {
 const view=buildMetaUiView(response({agentMessage:"👋 *Boas-vindas*\n\nOlá, sou a assistente da loja.\n\n*Converse à vontade*\n- Confira os produtos.",
  blocks:[{type:"welcome_animation",data:{url:"https://example.test/welcome.mp4"}}] as any,quickReplies:["Ver Produtos"]}));
 const shown=presentMetaUi(view,"welcome-order");
 assert.deepEqual(shown.messages.map(m=>m.type),["video","interactive"]);
 assert.match((shown.messages[1] as any).interactive.body.text,/^🤖 👋/);
 assert.match((shown.messages[1] as any).interactive.body.text,/💬 \*Converse à vontade\*/);
});

test("animated welcome keeps the robot before every greeting/help text even without a menu", () => {
  const view = buildMetaUiView(response({ agentMessage: "👋 *Olá!*\n\nSou sua assistente.\n\n💬 *Converse à vontade*\nPergunte sobre produtos.",
    blocks: [{ type: "welcome_animation", data: { url: "https://api.example.test/whatsapp/presentation/welcome-v2.webp" } }] as any }));
  const shown = presentMetaUi(view, "welcome-sticker");
  assert.deepEqual(shown.messages[0], { type: "sticker", media: { link: "https://api.example.test/whatsapp/presentation/welcome-v2.webp" } });
  assert.equal(shown.messages.length, 2);
  assert(shown.messages[1].type === "text" && shown.messages[1].text.body.includes("Olá") && shown.messages[1].text.body.includes("Converse à vontade"));
});

test("conversational spacing leaves raw Pix and links untouched", () => {
  const prose="Este é um texto publicado com informações suficientes para ajudar a escolher um produto e entender as opções que a loja oferece neste momento. Confira as informações e me diga o que você prefere para continuar com tranquilidade. Qual produto você quer conhecer?";
  assert(formatMetaConversation(prose).includes("\n\nConfira"));
  const pix="000201"+"1234567890".repeat(30);
  const shown=presentMetaUi(buildMetaUiView(response({blocks:[{type:"pix_payment",data:{copy_paste:pix}}] as any})),"pix");
  assert(shown.messages.some(m=>m.type==="text"&&m.text.body===pix));
  const link="https://example.test/checkout?reference=abc.def&token=literal";
  assert.equal(formatMetaConversation(link),link);
});

test("changing a variant gives a concise authoritative selection and keeps full details and constraints accessible", () => {
  const full="Texto publicado com instruções completas. ".repeat(20);
  const view=buildMetaUiView(response({agentMessage:"Confira sua seleção e continue:",state:{...response().state,selectedProductId:"p",selectedVariantId:"v50"},blocks:[
    {type:"product_card",data:{id:"p",name:"Sérum",price:12990,description:full,sellerName:"Loja parceira",variants:[{id:"v30",name:"Tamanho",value:"30 ml",price:12990,stock:4},{id:"v50",name:"Tamanho",value:"50 ml",price:18990,stock:4}],ruleNotices:[{message:"Mínimo de duas unidades."}]}},
    {type:"product_content",data:{blocks:[{type:"paragraph",props:{text:full}}]}},
  ] as any}),{selectionOnly:true});
  assert.match(view.body,/189,90/);assert.match(view.body,/50 ml/);assert.match(view.body,/Loja parceira/);assert.match(view.body,/Mínimo de duas/);
  assert(!view.body.includes(full));assert(view.body.length<400);
  const details=view.choices.find(c=>c.label==="Ver detalhes completos");
  assert(details?.action.kind==="tool"&&details.action.tool==="show_content"&&String(details.action.args.text).includes(full));
  assert(view.choices.some(c=>c.action.kind==="tool"&&c.action.tool==="add_item_to_cart"&&c.action.args.variantId==="v50"));
});

test("product details start with the actual photo, summarize and keep the full description available", () => {
  const description = "Informação publicada. ".repeat(100);
  const view = buildMetaUiView(response({ blocks: [{ type: "product_card", data: { id: "product", name: "Produto", price: 500,
    description, image: "https://images.unsplash.com/product.jpg", variants: [{ id: "variant", stock: 2 }] } }] }));
  const shown = presentMetaUi(view, "turn");
  assert.equal(shown.messages[0].type, "interactive");
  assert.equal((shown.messages[0] as any).interactive.header.image.link, "https://images.unsplash.com/product.jpg");
  assert.ok(!shown.messages.some(m => m.type === "text" && m.text.body.includes(description.trim())));
  const full = view.choices.find(c => c.label === "Ler descrição completa");
  assert.ok(full?.action.kind === "tool" && String(full.action.args.text).trim() === description.trim());
});

test("store rich text retains native bold, italic and heading hierarchy without HTML", () => {
  assert.equal(formatMetaText('<strong>Resumo</strong>\n<em>Entrega estimada</em>\n## Seu pedido\n**Total** <script>unsafe()</script>'), '*Resumo*\n_Entrega estimada_\n*Seu pedido*\n*Total* ');
});

test("welcome retains merchant copy and explicitly invites unrestricted conversation", () => {
  const message = metaWelcomeMessage("Olá! Encontre produtos e confira seu pedido.", "Athom", "Zyon");
  assert.match(message, /^Olá! Encontre produtos/);
  assert.match(message, /Sou \*Zyon\*, assistente virtual da \*Athom\*/);
  assert.match(message, /Mas fique à vontade para conversar comigo da forma que achar melhor/);
  assert.match(message, /\*Menu principal\*/);
  assert.doesNotMatch(message, /\/atalhos/);
  assert.ok(message.includes("Olá! Encontre produtos e confira seu pedido."));
});

test("catalog preserves canonical ordering and places photos inside their own product cards", () => {
  const view = withMetaCartNavigation(buildMetaUiView(response({ blocks: [{ type: "product_carousel", data: { products: [
    { id: "test", name: "Teste", price: 500 }, { id: "serum", name: "Sérum", price: 18990, image: "https://cdn.example/serum.jpg" },
  ] } }] })), true);
  const shown = presentMetaUi(view, "turn");
  assert.equal(shown.messages.filter(m => m.type === "image").length, 0);
  const products = shown.numericSelections.filter(a => a.kind === "tool" && a.tool === "get_product_details");
  assert.deepEqual(products.map(a => a.kind === "tool" && a.args.productId), ["test", "serum"]);
  const cards = native(shown).filter(m => m.type === "button");
  assert.match(cards[0].body.text, /Teste/); assert.match(cards[1].body.text, /Sérum/);
  assert.equal(cards[1].header.image.link, "https://cdn.example/serum.jpg");
  assert.equal(cards.at(-1).action.buttons.at(-1).reply.title, "Menu principal");
});

test("cart uses one native product list while preserving authoritative quantities, totals and checkout controls", () => {
  const input = response({ blocks: [{ type: "cart_summary", data: { items: [
    { variantId: "v", name: "Sérum", quantity: 2, price: 189.9, subtotal: 379.8, imageUrl: "https://cdn.example/serum.jpg" },
    { variantId: "other", name: "Bruma", quantity: 1, price: 50, subtotal: 50, imageUrl: "https://cdn.example/bruma.jpg" },
  ], subtotal: 429.8, total: 429.8 } }] as any });
  input.state = { ...input.state, catalogId: "12345", catalogRetailerIds: { v: "v", other: "other" }, catalogPrices: { v: 18990, other: 5000 } };
  const before = structuredClone(input);
  const view = buildMetaUiView(input), shown = presentMetaUi(view, "cart");
  assert.deepEqual(input, before);
  assert.equal(shown.messages.filter(m => m.type === "image").length, 0);
  const catalog = native(shown).filter(m => m.type === "product_list");
  assert.equal(catalog.length, 1);
  assert.deepEqual(catalog[0].action, { catalog_id: "12345", sections: [{ title: "Itens da sua compra", product_items: [
    { product_retailer_id: "v" }, { product_retailer_id: "other" },
  ] }] });
  assert.match(view.body, /2× \*Sérum\* — R\$\s379,80/);
  assert.match(view.body, /\*Total: R\$\s429,80\*/);
  assert.match(catalog[0].body.text, /Enviar um carrinho.*adiciona as unidades/);
  assert.ok(view.choices.some(c => c.action.kind === "tool" && c.action.tool === "checkout"));
  assert.ok(view.choices.some(c => c.action.kind === "cart_edit_items"));
  const editing = buildMetaUiView(input, { cartEditing: true });
  assert.ok(editing.choices.some(c => c.action.kind === "tool" && c.action.tool === "edit_cart_item" && c.action.args.quantity === 2));
});

test("unlinked, stale-price, customized and scheduled cart items never appear in the native list or as separate photos", () => {
  const line = { variantId: "v", name: "Produto", quantity: 2, price: 10, subtotal: 20, imageUrl: "https://cdn.example/product.jpg" };
  for (const [state, item] of [
    [{}, line], [{ catalogId: "12345", catalogRetailerIds: { v: "v" } }, line],
    [{ catalogId: "12345", catalogRetailerIds: { v: "v" }, catalogPrices: { v: 999 } }, line],
    [{ catalogId: "12345", catalogRetailerIds: { v: "v" }, catalogPrices: { v: 1000 } }, { ...line, selectedOptions: [{ itemName: "Extra" }] }],
    [{ catalogId: "12345", catalogRetailerIds: { v: "v" }, catalogPrices: { v: 1000 } }, { ...line, selectedServiceSlotId: "slot" }],
  ] as any[]) {
    const input = response({ blocks: [{ type: "cart_summary", data: { items: [item], subtotal: 20, total: 20 } }] as any });
    Object.assign(input.state, state);
    const view = buildMetaUiView(input);
    assert.deepEqual(view.media, []); assert.match(view.body, /\*Total: R\$\s20,00\*/);
  }
});

test("native cart lists deduplicate retailer IDs, omit unmapped lines and respect Meta's 30-product limit", () => {
  const lines = Array.from({ length: 32 }, (_, i) => ({ variantId: `v${i}`, name: `Produto ${i}`, quantity: 1, price: 10, subtotal: 10 }));
  const input = response({ blocks: [{ type: "cart_summary", data: { items: [...lines, lines[0], { ...lines[0], variantId: "missing" }], subtotal: 340, total: 340 } }] as any });
  Object.assign(input.state, { catalogId: "12345", catalogRetailerIds: Object.fromEntries(lines.map(i => [i.variantId, i.variantId])), catalogPrices: Object.fromEntries(lines.map(i => [i.variantId, 1000])) });
  const view = buildMetaUiView(input), catalog = view.media[0] as any;
  assert.equal(catalog.interactive.action.sections[0].product_items.length, 30);
  assert.equal(new Set(catalog.interactive.action.sections[0].product_items.map((i: any) => i.product_retailer_id)).size, 30);
  assert.match(catalog.interactive.body.text, /primeiros 30 produtos/);
  assert.equal((view.body.match(/1× \*Produto 0\*/g) ?? []).length, 3);
  assert.equal((view.body.match(/\*Total:/g) ?? []).length, 1);
});

test("adding a product confirms the authoritative cart without repeating its product photo or details", () => {
  const shown = presentMetaUi(withMetaCartNavigation(buildMetaUiView(response({ blocks: [
    { type: "cart_add_result", data: { status: "succeeded" } },
    { type: "cart_summary", data: { items: [{ variantId: "v", name: "Protetor", quantity: 1, subtotal: 99.9, imageUrl: "https://example.com/protetor.jpg" }], subtotal: 99.9, total: 99.9 } },
  ] as any })), true), "added");
  assert.deepEqual(shown.messages.map(m => m.type), ["interactive"]);
  const body = (shown.messages[0] as any).interactive.body.text;
  assert.match(body, /Item adicionado ao carrinho/);
  assert.match(body, /1× \*Protetor\* — R\$\s99,90/);
  assert.ok(!body.includes("Descrição"));
  assert.ok(shown.numericSelections.some(a => a.kind === "tool" && a.tool === "checkout"));
});

test("short published descriptions stay honest and the details menu never offers to repeat the same information", () => {
  const description = "Protetor facial de uso diário para completar o cuidado da manhã.";
  const view = buildMetaUiView(response({ quickReplies: ["Mais Informações", "Ver Avaliações"], blocks: [
    { type: "product_card", data: { id: "p", name: "Protetor", price: 9990, description, variants: [{ id: "v", stock: 2, name: "Tamanho", value: "40 g" }] } },
  ] }));
  assert.ok(view.body.includes(description));
  assert.ok(view.body.includes("*Tamanho:* 40 g"));
  assert.ok(!view.body.includes("Informações do produto"));
  assert.ok(!view.choices.some(c => c.label === "Mais Informações"));
  assert.ok(view.choices.some(c => c.label === "Ver Avaliações"));
});

test("menu pagination preserves rich text and media controls without resending product information", () => {
  const view = withMetaCartNavigation(buildMetaUiView(response({ blocks: [
    { type: "product_card", data: { id: "p", name: "Sérum", price: 500, description: "Descrição completa", image: "https://example.com/serum.jpg", variants: [{ id: "v", stock: 2 }] } },
    { type: "product_content", data: { blocks: Array.from({ length: 7 }, (_, i) => ({ type: "faq", items: [{ question: `Pergunta ${i}`, answer: `Resposta ${i}` }] })) } },
  ] as any })), true);
  const first = presentMetaUi(view, "opened", 0);
  assert.ok(first.totalPages > 1);
  const next = presentMetaUi(view, "page", 1, { navigationOnly: true });
  assert.deepEqual(next.messages.map(m => m.type), ["interactive"]);
  assert.ok(next.numericSelections.some(a => a.kind === "tool" && a.tool === "show_content"));
  assert.ok(view.body.includes("Descrição completa"));
  assert.equal(view.media.length, 1);
});
test("catalog pages expose every product without sending a separate photo for each", () => {
  const view = buildMetaUiView(response({ blocks: [{ type: "product_carousel", data: { products: Array.from({ length: 20 }, (_, i) => ({ id: `p${i}`, name: `Produto ${i}`, price: 1000 + i, image: `https://example.com/${i}.jpg` })) } }] }));
  const first = presentMetaUi(view, "turn", 0);
  const second = presentMetaUi(view, "turn", 1, { includeMedia: true, navigationOnly: true });
  assert.equal(first.messages.filter(m => m.type === "image").length, 0);
  assert.equal(second.messages.filter(m => m.type === "image").length, 0);
  assert.equal(native(first).filter(m => m.header?.type === "image").length, 10);
  assert.equal(native(second).filter(m => m.header?.type === "image").length, 10);
  assert.equal(second.numericSelections[0].kind === "tool" && second.numericSelections[0].args.productId, "p10");
  assert(native(second).every(m => m.action.buttons.length <= 3));
});
test("secure checkout button preserves the entire signed URL without text-formatting its credentials", () => {
  const url = "https://widget.example/?embedToken=signed_token.signature&merchantId=own";
  const shown = presentMetaUi(buildMetaUiView(response({ blocks: [{ type: "checkout_redirect", data: { url } }] })), "turn");
  const button = native(shown).find(item => item.type === "cta_url");
  assert.equal(button.action.parameters.url, url);
  assert.ok(!shown.messages.some(message => message.type === "text" && message.text.body.includes("signed_token")));
});

test("all configured quick replies remain selectable across native pages", () => {
  const labels = Array.from({ length: 31 }, (_, i) => `Pergunta completa ${i + 1}`);
  const view = buildMetaUiView(response({ quickReplies: labels }));
  const seen: string[] = [];
  for (let page = 0; page < Math.ceil(labels.length / 7); page++) {
    const shown = presentMetaUi(view, "turn", page, { canGoBack: true });
    const list = native(shown)[0];
    assert.equal(list.type, "list");
    assert.ok(list.action.sections[0].rows.length <= 10);
    for (const action of Object.values(shown.selections)) if (action.kind === "message") seen.push(action.message);
  }
  assert.deepEqual(seen, labels);
});

test("short choices use native buttons and IDs remain bound to the original action", () => {
  const view = buildMetaUiView(response({ quickReplies: ["Ver produtos", "Suporte"] }));
  const shown = presentMetaUi(view, "turn-a");
  const button = native(shown)[0].action.buttons[0].reply;
  assert.equal(native(shown)[0].type, "button");
  assert.deepEqual(shown.selections[button.id], { kind: "tool", tool: "search_products", args: { query: "*" } });
  assert.notEqual(button.id, native(presentMetaUi(view, "turn-b"))[0].action.buttons[0].reply.id);
});

test("duplicate or abbreviated titles cannot swap the selected product ID", () => {
  const name = "Produto com nome longo igual em duas variantes";
  const view = buildMetaUiView(response({ blocks: [{ type: "product_carousel", data: { products: [{ id: "p1", name, priceFormatted: "R$ 10,00" }, { id: "p2", name, priceFormatted: "R$ 20,00" }] } }] as any }));
  const shown = presentMetaUi(view, "turn");
  const actions = Object.values(shown.selections).filter(a => a.kind === "tool");
  assert.deepEqual(actions.map(a => a.kind === "tool" ? a.args.productId : null), ["p1", "p2"]);
  assert.equal(shown.numericSelections.filter(action => action.kind === "tool" && action.tool === "get_product_details").length, 2);
});

test("a product with multiple variants never authorizes adding the first variant", () => {
  const product = { type: "product_card", data: { id: "p1", name: "Camiseta", price: 1990, inStock: true, variants: [{ id: "v1", value: "P", stock: 3 }, { id: "v2", value: "M", stock: 2 }] } };
  const unselected = buildMetaUiView(response({ blocks: [product] as any, quickReplies: ["Adicionar ao carrinho"] }));
  assert.ok(!unselected.choices.some(c => c.action.kind === "tool" && c.action.tool === "add_item_to_cart"));
  const selectedResponse = response({ blocks: [product] as any });
  selectedResponse.state.selectedProductId = "p1"; selectedResponse.state.selectedVariantId = "v2";
  const add = buildMetaUiView(selectedResponse).choices.find(c => c.action.kind === "tool" && c.action.tool === "add_item_to_cart");
  assert.equal(add?.action.kind === "tool" ? add.action.args.variantId : undefined, "v2");
});

test("a shopper can change an available variant after selecting one and its displayed price and add action follow that choice", () => {
  const base = response({ blocks: [{ type: "product_card", data: { id: "p", name: "Sérum", price: 12990, priceFormatted: "R$ 129,90", inStock: true,
    variants: [{ id: "small", name: "volume", value: "30 ml", price: 12990, priceFormatted: "R$ 129,90", stock: 4 },
      { id: "large", name: "volume", value: "50 ml", price: 18990, priceFormatted: "R$ 189,90", stock: 3 }, { id: "sold", value: "100 ml", stock: 0 }] } }] });
  for (const [selectedVariantId, price] of [["small", "129,90"], ["large", "189,90"]]) {
    const view = buildMetaUiView({ ...base, state: { ...base.state, selectedProductId: "p", selectedVariantId } });
    assert.deepEqual(view.choices.filter(c => c.action.kind === "variant").map(c => c.action.kind === "variant" && c.action.variantId), ["small", "large"]);
    assert.ok(view.choices.some(c => c.label === `✓ Volume: ${selectedVariantId === "small" ? "30 ml" : "50 ml"}`));
    assert.ok(view.body.includes(`*R$ ${price}*`));
    const add = view.choices.find(c => c.action.kind === "tool" && c.action.tool === "add_item_to_cart");
    assert.equal(add?.action.kind === "tool" && add.action.args.variantId, selectedVariantId);
    const shown = presentMetaUi(withMetaCartNavigation(view, true), "selected");
    assert.deepEqual(shown.numericSelections.slice(0, 3).map(a => a.kind === "tool" ? a.tool : a.kind), ["variant", "variant", "add_item_to_cart"]);
    const menu = native(shown).find(item => item.type === "list");
    assert.equal(menu.header, undefined);
    assert.equal(menu.action.button, "Escolher variação");
    assert.match(menu.action.sections[0].rows[0].title, /Volume: 30 ml/);
    assert.match(menu.action.sections[0].rows[1].title, /Volume: 50 ml/);
    assert.match(menu.body.text, /Selecionado: Volume:/);
  }
});

test("required food options precede authorization to add the product", () => {
  const block = { type: "product_card", data: { id: "pizza", name: "Pizza", price: 3000, inStock: true, variants: [{ id: "v1", value: "Única", stock: 1 }], optionGroups: [{ id: "size", name: "Tamanho", required: true, items: [{ id: "large", name: "Grande", priceModifierInCents: 1000 }] }] } };
  const before = buildMetaUiView(response({ blocks: [block] as any }));
  assert.equal(before.choices[0].action.kind, "option");
  assert.ok(!before.choices.some(c => c.action.kind === "tool" && c.action.tool === "add_item_to_cart"));
});

test("Pix payload is sent alone after its instructions and amount uses cents", () => {
  const code = "000201PIX-COPIA-E-COLA";
  const shown = presentMetaUi(buildMetaUiView(response({ blocks: [{ type: "payment_intent", data: { amount_cents: 10000, copy_paste: code } }] })), "turn");
  const text = shown.messages.filter(m => m.type === "text");
  assert.ok(text[0].type === "text" && text[0].text.body.includes("100,00"));
  assert.equal(text[1].type === "text" ? text[1].text.body : null, code);
});

test("rich content preserves ordered text, real media, tables and FAQ selections", () => {
  const shown = buildMetaUiView(response({ blocks: [{ type: "product_content", data: { blocks: [
    { type: "paragraph", order: 2, text: "Texto depois" }, { type: "heading", order: 1, text: "Título primeiro" },
    { type: "table", order: 3, headers: ["Peso"], rows: [["1 kg"]] },
    { type: "image", order: 4, src: "https://example.com/photo.jpg", alt: "Produto" },
    { type: "image", order: 5, src: "javascript:alert(1)" },
    { type: "faq", order: 6, items: [{ question: "Tem garantia?", answer: "12 meses" }] },
  ] } }] }));
  assert.ok(shown.body.indexOf("Título primeiro") < shown.body.indexOf("Texto depois"));
  assert.ok(shown.body.includes("Peso: 1 kg"));
  assert.equal(shown.media.length, 1);
  assert.equal(shown.choices[0].action.kind === "tool" ? shown.choices[0].action.args.text : null, "*Tem garantia?*\n\n12 meses");
});

test("numeric presentation preserves the same actions as a native menu", () => {
  const view = buildMetaUiView(response({ quickReplies: ["Ver produtos", "Categorias", "Suporte", "Ofertas"] }));
  const nativeMenu = presentMetaUi(view, "turn"); const numeric = presentMetaUi(view, "turn", 0, { native: false });
  assert.deepEqual(numeric.numericSelections, nativeMenu.numericSelections);
  assert.equal(native(numeric).length, 0);
});

test("long content and every media remain accessible without flooding the conversation", () => {
  const text = "Detalhes do produto. ".repeat(900);
  const view = buildMetaUiView(response({ blocks: [{ type: "product_content", data: { blocks: [
    { type: "paragraph", text }, ...Array.from({ length: 9 }, (_, i) => ({ type: "image", src: `https://example.com/${i}.jpg` })),
  ] } }] }));
  const shown = presentMetaUi(view, "turn");
  assert.equal(shown.messages.filter(m => m.type === "image").length, 3);
  assert.ok(Object.values(shown.selections).some(a => a.kind === "tool" && a.tool === "media_page" && (a.args.media as unknown[]).length === 6));
  assert.ok(Object.values(shown.selections).some(a => a.kind === "tool" && a.tool === "show_content" && String(a.args.text).length > 7000));
  assert.ok(shown.messages.filter(m => m.type === "text").length <= 2);
});

test("checkout uses the payable total including the fee and real shipping selection", () => {
  const view = buildMetaUiView(response({ blocks: [
    { type: "checkout_summary", data: { items: [{ name: "Item", quantity: 2, line_total: 100 }], totals: { subtotal: 100, shipping: 10, discount: 5, service_fee: 0.99, total: 105, total_to_pay: 105.99 } } },
    { type: "shipping_options", data: { options: [{ name: "PAC", price: 10, days: 5, responseLabel: "Correios PAC (5 dias) - R$ 10,00" }] } },
  ] }));
  assert.match(view.body, /105,99/); assert.match(view.body, /Taxa de serviço/);
  assert.deepEqual(view.choices[0].action, { kind: "message", message: "Correios PAC (5 dias) - R$ 10,00" });
});

test("hybrid shipping retains provider currency and local minutes in the WhatsApp menu", () => {
  const view = buildMetaUiView(response({ blocks: [{ type: "shipping_options", data: { options: [
    { carrier: "own_delivery_flat", name: "Entrega própria", price: 8, days: 0, estimatedUnit: "minutes", estimatedValue: 60, responseLabel: "Entrega própria (60 minutos) - R$ 8,00" },
    { carrier: "melhor-envio-1", name: "Correios PAC", price: 1840, priceFormatted: "R$ 18,40", days: 5 },
  ] } }] }));
  assert.equal(view.choices[0].description, "R$ 8,00 · 60 minutos");
  assert.equal(view.choices[0].label, "Entrega própria");
  assert.equal(view.choices[1].label, "Correios PAC");
  assert.equal(view.choices[1].description, "R$ 18,40 · 5 dias úteis");
  assert.deepEqual(view.choices[1].action, { kind: "message", message: "Escolho o frete Correios PAC" });
  assert.deepEqual(view.choices[0].action, { kind: "message", message: "Entrega própria (60 minutos) - R$ 8,00" });
});

test("a scheduled service cannot be added before a selectable slot is chosen", () => {
  const base = response({ blocks: [{ type: "product_card", data: { id: "service", name: "Consulta", price: 10000, priceFormatted: "R$ 100,00", inStock: true, productType: "service",
    variants: [{ id: "v1", value: "Consulta", stock: 0 }], serviceSchedule: { slots: [
      { slotId: "past", date: "2026-01-01", startTime: "10:00", durationMinutes: 30, timeZone: "America/Sao_Paulo", selectable: false },
      { slotId: "future", date: "2026-12-01", startTime: "10:00", durationMinutes: 30, timeZone: "America/Sao_Paulo", selectable: true },
    ] } } } as any] });
  const before = buildMetaUiView(base);
  assert.equal(before.choices.some(c => c.action.kind === "tool" && c.action.tool === "add_item_to_cart"), false);
  assert.deepEqual(before.choices.find(c => c.action.kind === "slot")?.action, { kind: "slot", productId: "service", slotId: "future" });
  const after = buildMetaUiView({ ...base, state: { ...base.state, selectedServiceSlotId: "future" } });
  const add = after.choices.find(c => c.action.kind === "tool" && c.action.tool === "add_item_to_cart");
  assert.equal(add?.action.kind === "tool" ? add.action.args.selectedServiceSlotId : null, "future");
});

test("every rich-content add CTA uses the selected variant instead of reopening details", () => {
  const base = response({ blocks: [
    { type: "product_card", data: { id: "serum", name: "Serum", inStock: true, variants: [
      { id: "small", value: "30 ml", stock: 4 }, { id: "large", value: "50 ml", stock: 24 },
    ] } },
    { type: "product_content", data: { productId: "serum", blocks: [
      { type: "banner", ctaAction: "add_to_cart", ctaLabel: "Adicionar ao carrinho" },
      { type: "button", linkType: "add_to_cart", label: "Adicionar ao carrinho" },
    ] } },
  ] as any, quickReplies: ["Adicionar ao Carrinho", "Mais Informações"] });
  const view = buildMetaUiView({ ...base, state: { ...base.state, selectedProductId: "serum", selectedVariantId: "large" } });
  const adds = view.choices.filter(c => /^adicionar.*carrinho$/i.test(c.label));
  assert.equal(adds.length, 1, "the shopper must never see competing Add actions");
  assert.equal(adds[0].action.kind === "tool" && adds[0].action.tool, "add_item_to_cart");
  assert.equal(adds[0].action.kind === "tool" && adds[0].action.args.variantId, "large");
});

test("rich CTAs cannot bypass missing variants, required options or unavailable stock", () => {
  for (const patch of [
    { variants: [{ id: "v1", stock: 2 }, { id: "v2", stock: 2 }] },
    { variants: [{ id: "v1", stock: 2 }], optionGroups: [{ id: "size", name: "Tamanho", required: true, items: [{ id: "large", name: "Grande" }] }] },
    { inStock: false, variants: [{ id: "v1", stock: 0 }] },
  ]) {
    const view = buildMetaUiView(response({ blocks: [
      { type: "product_card", data: { id: "p1", name: "Produto", inStock: true, ...patch } },
      { type: "product_content", data: { productId: "p1", blocks: [{ type: "button", linkType: "add_to_cart", label: "Adicionar ao carrinho" }] } },
    ] as any }));
    assert.equal(view.choices.some(c => /^adicionar.*carrinho$/i.test(c.label)), false);
  }
});

test("a remembered sold-out or foreign variant never produces an Add action", () => {
  for (const selectedVariantId of ["sold-out", "foreign"]) {
    const base = response({ blocks: [{ type: "product_card", data: { id: "p1", name: "Produto", inStock: true,
      variants: [{ id: "available", stock: 2 }, { id: "sold-out", stock: 0 }] } }] as any });
    const view = buildMetaUiView({ ...base, state: { ...base.state, selectedProductId: "p1", selectedVariantId } });
    assert.equal(view.choices.some(c => c.action.kind === "tool" && c.action.tool === "add_item_to_cart"), false);
    assert.ok(view.choices.some(c => c.action.kind === "variant" && c.action.variantId === "available"));
  }
});

test("a cross-sell opens its authoritative product ID while preserving the storefront variant reference", () => {
  const view = buildMetaUiView(response({ blocks: [{ type: "cross_sell", data: { products: [
    { id: "variant-creme", productId: "product-creme", name: "Creme", priceFormatted: "R$ 10,00" },
  ] } }] as any }));
  assert.deepEqual(view.choices[0].action, { kind: "tool", tool: "get_product_details", args: { productId: "product-creme" } });
});

test("an actual cart always offers checkout and shopping navigation even with welcome-only shortcuts", () => {
  const view = buildMetaUiView(response({ blocks: [{ type: "cart_summary", data: { items: [
    { variantId: "large", productName: "Serum 50 ml", quantity: 1, subtotal: 189.90 },
  ], total: 189.90 } }] as any, quickReplies: ["Ver Produtos", "Categorias"] }));
  assert.ok(view.choices.some(c => c.action.kind === "tool" && c.action.tool === "checkout"));
  assert.ok(view.choices.some(c => c.action.kind === "tool" && c.action.tool === "search_products"));
});

test("an empty cart offers shopping navigation and cannot expose a checkout control", () => {
  const view = buildMetaUiView(response({ blocks: [{ type: "cart_summary", data: { items: [], total: 0 } }] as any,
    quickReplies: ["Finalizar Compra", "Continuar Comprando"] }));
  assert.ok(!view.choices.some(c => c.action.kind === "tool" && c.action.tool === "checkout"));
  assert.ok(view.choices.some(c => c.action.kind === "tool" && c.action.tool === "search_products"));
});

test("every catalog page contains products, pagination and one main-menu entry without global shortcuts", () => {
  const base = buildMetaUiView(response({ blocks: [{ type: "product_carousel", data: { products: Array.from({ length: 16 }, (_, i) => ({ id: `p${i}`, name: `Produto ${i}`, price: 500, image: `https://img.example/${i}.jpg` })) } }] as any }));
  const view = withMetaCartNavigation(base, true);
  const seen = new Set<string>();
  const first = presentMetaUi(view, "turn", 0, { canGoBack: true });
  for (let page = 0; page < first.totalPages; page++) {
    const shown = presentMetaUi(view, "turn", page, { canGoBack: true });
    assert.equal(shown.numericSelections.filter(action => action.kind === "message" && action.message === "/atalhos").length, 1);
    assert.ok(shown.numericSelections.every(action => action.kind === "page" || action.kind === "message" && action.message === "/atalhos"
      || action.kind === "tool" && action.tool === "get_product_details"));
    assert.equal(native(shown).filter(m => m.header?.type === "image").length, Math.min(10, 16 - page * 10));
    for (const control of native(shown)) {
      if (control.type === "button") assert.ok(control.action.buttons.length <= 3, "each card respects the native button limit");
      else if (control.type === "list") assert.ok(control.action.sections[0].rows.length <= 10, "native lists respect their row limit");
    }
    for (const action of shown.numericSelections) if (action.kind === "tool" && action.tool === "get_product_details") seen.add(String(action.args.productId));
  }
  assert.equal(seen.size, 16);
  const empty = withMetaCartNavigation(view, false);
  assert.ok(empty.choices.every(c => c.action.kind !== "tool" || !["get_cart", "checkout"].includes(c.action.tool)));
});

test('product detail keeps its hero and variation choices ahead of complementary products', () => {
  const view = withMetaCartNavigation(buildMetaUiView(response({ blocks: [
    {type:'product_card',data:{id:'serum',name:'Sérum',price:12990,description:'Descrição completa',image:'https://example.com/serum.jpg',images:['https://example.com/serum.jpg'],variants:[{id:'small',value:'30 ml',stock:2},{id:'large',value:'50 ml',stock:3}]}},
    {type:'cross_sell',data:{products:[{id:'mist',name:'Bruma',price:9990,image:'https://example.com/mist.jpg'},{id:'cream',name:'Creme',price:10990,image:'https://example.com/cream.jpg'}]}}
  ] })),false);
  const shown=presentMetaUi(view,'details');
  assert.deepEqual(shown.messages.filter(m=>m.type==='image').map(m=>m.type==='image'&&m.media.link),['https://example.com/serum.jpg']);
  assert.equal(shown.numericSelections[0].kind,'variant');assert.equal(shown.numericSelections[1].kind,'variant');
  assert.match(native(shown)[0].body.text,/Escolha a variação/);
});

test('catalog returns to the main menu instead of exposing a second shortcut menu', () => {
  const view=withMetaCartNavigation(buildMetaUiView(response({blocks:[{type:'product_carousel',data:{products:[{id:'only',name:'Produto',price:500,image:'https://example.com/product.jpg'}]}}],quickReplies:['Selecionar Produto','Filtrar Produtos','Categorias','Ofertas do Dia']})),false);
  const shown=presentMetaUi(view,'catalog');
  assert.equal(shown.totalPages,1);
  assert.equal(shown.numericSelections.filter(a=>a.kind==='tool'&&a.tool==='get_product_details').length,1);
  assert.ok(shown.numericSelections.some(a=>a.kind==='message'&&a.message==='/atalhos'));
  assert.ok(!shown.numericSelections.some(a=>a.kind==='catalog_options'));
  assert.ok(!shown.numericSelections.some(a=>a.kind==='message'&&a.message==='Selecionar Produto'));
  const withoutMedia=presentMetaUi(view,'refreshed',0,{includeMedia:false});
  assert.equal(withoutMedia.messages.filter(m=>m.type==='image').length,0);
});

test('all catalog products remain reachable without extra shortcut or back rows', () => {
  const view = withMetaCartNavigation(buildMetaUiView(response({ blocks: [{ type: 'product_carousel', data: {
    products: Array.from({ length: 18 }, (_, i) => ({ id: `p${i}`, name: `Produto ${i}`, price: 500, image: `https://example.com/${i}.jpg` })),
  } }], quickReplies: ['Selecionar Produto', 'Filtrar Produtos', 'Categorias', 'Ofertas do Dia'] })), true);
  const first = presentMetaUi(view, 'catalog', 0, { canGoBack: true });
  const products = new Set();
  for (let page = 0; page < first.totalPages; page++) {
    const shown = presentMetaUi(view, 'catalog', page, { canGoBack: true });
    assert.equal(shown.numericSelections.filter(a => a.kind === 'message' && a.message === '/atalhos').length, 1);
    assert.ok(shown.numericSelections.every(a => a.kind === 'page' || a.kind === 'message' && a.message === '/atalhos'
      || a.kind === 'tool' && a.tool === 'get_product_details'));
    assert.equal(native(shown).filter(m => m.header?.type === "image").length, Math.min(10, 18 - page * 10));
    for (const control of native(shown)) assert.ok(control.action.buttons.length <= 3);
    for (const action of shown.numericSelections) if (action.kind === 'tool' && action.tool === 'get_product_details') products.add(action.args.productId);
  }
  assert.equal(products.size, 18);
});

for (const type of ['product_carousel', 'cross_sell', 'marketplace_products', 'wishlist']) test(`fresh and persisted ${type} menus show only products and main-menu navigation`, () => {
  const products = [{ id: 'one', name: 'Produto relacionado', price: 6000 }];
  const view = buildMetaUiView(response({ blocks: [{ type, data: type === 'wishlist' ? { items: products } : { products } }] as any,
    quickReplies: ['Ver carrinho', 'Ver produtos', 'Categorias', 'Finalizar compra'] }));
  const stale = { ...view, choices: [...view.choices, { label: 'Ver carrinho', action: { kind: 'tool' as const, tool: 'get_cart', args: {} } }] };
  for (const current of [withMetaCartNavigation(view, true), stale]) for (const mode of [true, false]) {
    const shown = presentMetaUi(current, 'hierarchy', 0, { native: mode, canGoBack: true });
    assert.deepEqual(shown.numericSelections, [{ kind: 'tool', tool: 'get_product_details', args: { productId: 'one' } },
      ...(type === 'wishlist' ? [{ kind: 'tool', tool: 'remove_from_wishlist', args: { productId: 'one' } }] : []),
      { kind: 'message', message: '/atalhos' }]);
    assert(!JSON.stringify(shown.messages).includes('Outras opções'));
  }
});

test('generic native controls use the requested instruction without the compass icon', () => {
  for (const labels of [['Ajuda'], ['Uma opção com um título comprido', 'Outra opção']]) {
    const shown = presentMetaUi(buildMetaUiView(response({ quickReplies: labels })), 'copy');
    const menu = native(shown)[0];
    assert.equal(menu.body.text, 'Navegue no menu e explore as opções');
    assert.equal(menu.footer, undefined);
    assert(!JSON.stringify(menu).includes('🧭'));
  }
});

test('payment actions remain first within checkout even when the response includes complementary products',()=>{
  const view=withMetaCartNavigation(buildMetaUiView(response({state:{...response().state,stage:'checkout',cartHasItems:true},blocks:[
    {type:'product_carousel',data:{products:[{id:'extra',name:'Complemento',price:500,image:'https://example.com/extra.jpg'}]}},
    {type:'payment_methods',data:{methods:[{key:'card',label:'Cartão de crédito'}],nativePayment:true,fingerprint:'current'}}
  ]})),true);
  const shown=presentMetaUi(view,'checkout');
  assert.equal(shown.numericSelections[0].kind==='tool'&&shown.numericSelections[0].tool,'create_payment');
  assert.equal(shown.numericSelections.some(a=>a.kind==='tool'&&['get_cart','search_products','checkout'].includes(a.tool)),false);
  assert.ok(!shown.messages.some(m=>m.type==='image'));
  assert.match(native(shown)[0].body.text,/pedido/);
});

test('persisted JSONB key order cannot duplicate discovery shortcuts on the next menu',()=>{
  const original=buildMetaUiView(response({quickReplies:['Ver Produtos','Encontrar Produto']}));
  const persisted={...original,choices:original.choices.map(choice=>({...choice,action:JSON.parse(JSON.stringify(choice.action,(_key,entry)=>entry&&typeof entry==='object'&&!Array.isArray(entry)?Object.fromEntries(Object.entries(entry).sort(([a],[b])=>a.localeCompare(b))):entry))}))};
  const view=withMetaCartNavigation(persisted,false);
  assert.equal(view.choices.filter(choice=>choice.label==='Ver produtos').length,1);
  assert.equal(view.choices.filter(choice=>choice.label==='Encontrar produto').length,1);
  assert.equal(view.choices.length,3);
  assert.equal(view.choices.filter(choice=>choice.label==='Menu principal').length,1);
});

test("cart photo keeps the summary once and preserves the full native action map", () => {
  const imageUrl = "https://example.com/remote.jpg";
  const view = buildMetaUiView(response({ blocks: [{ type: "cart_summary", data: {
    items: [{ productName: "Apresentador", imageUrl, quantity: 1, subtotal: 199.90, variantId: "v" }],
    total: 199.90, subtotal: 199.90,
  } }] as any }), { cartEditing: true });
  for (const count of [2, 5]) {
    const page = { ...view, choices: Array.from({ length: count }, (_, index) => ({
      label: "Opção " + index, action: { kind: "message" as const, message: String(index) },
    })) };
    const shown = presentMetaUi(page, "test");
    const plain = presentMetaUi(page, "test", 0, { includeMedia: false });
    assert.deepEqual(shown.selections, plain.selections);
    assert.equal(JSON.stringify(shown.messages).split("Apresentador").length, 2);
    assert.ok(!JSON.stringify(plain.messages).includes(imageUrl));
    if (count === 2) assert.equal(native(shown)[0].header.image.link, imageUrl);
    else {
      assert.deepEqual(shown.messages.map(m => m.type), ["image", "interactive"]);
      assert.equal(native(shown)[0].action.sections[0].rows.length, 5);
    }
  }
});
