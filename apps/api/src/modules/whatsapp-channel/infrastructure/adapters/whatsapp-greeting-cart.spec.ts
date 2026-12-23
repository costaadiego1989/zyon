import test from "node:test";
import assert from "node:assert/strict";
import { CheckoutWhatsAppConversationAdapter } from "./checkout-whatsapp-conversation.adapter.js";
import { resolveMetaStoreTextAction } from "../../domain/ui/meta-store-actions.js";
import { buildMetaUiView, presentMetaUi } from "../../domain/ui/meta-ui-renderer.js";
import type { WhatsAppConversationState } from "../../domain/ui/meta-ui.types.js";

const buyer = { globalUserId: "guest", phone: "5511999990000" };
const state = (): WhatsAppConversationState => ({ version: 1, conversationId: "cart", stage: "store", history: [], revision: "", page: 0, previousViews: [] });

test("a recovered checkout greets once and Meu carrinho reads the same cart", async () => {
  const calls: any[] = [];
  const session = { chatHistory: [], globalUserId: buyer.globalUserId, merchantId: "shop", sessionId: "checkout", conversationId: "chat", cart: { cart_ref: "cart", total: 49, items: [{ name: "Mouse", quantity: 1, price: 49, productType: "physical" }] },
    shipping: { carrier: "PAC", method: "PAC", customerPrice: 0 },
    customer: { email: "qa@example.invalid", email_verified: true, address_verified: true, address: { zip: "01310100", city: "São Paulo", state: "SP", complement: "", street: "Rua", number: "1" }, fullName: "Diego", phone: buyer.phone, phone_verified: true } };
  const adapter = new CheckoutWhatsAppConversationAdapter({} as any, { getSession: async () => session } as any,
    { execute: async (input: any) => {
      calls.push(input);
      return input.ui_action?.tool === "get_cart"
        ? { message: "Seu carrinho", blocks: [{ type: "cart_summary", data: { items: [{ productName: "Mouse", quantity: 1, subtotal: 49 }], total: 49 } }], suggested_next: [] }
        : { message: "Oi! Sou o segundo assistente", blocks: [], suggested_next: [] };
    } } as any, { executeForMerchant: async () => ({ name: "Athom", agentName: "Zyon" }) } as any,
    undefined, undefined, undefined, undefined, undefined, undefined,
    { storefrontCart: { findUnique: async () => ({ expiresAt: new Date(Date.now()+60000), items: [{}] }) } } as any,
    { recognize: async () => ({ owner: { merchantId: "shop", conversationId: "cart", phone: buyer.phone } }) } as any);
  const welcome = await adapter.respondStore({ merchantId: "shop", buyer, message: "oi", state: { ...state(),
    stage: "checkout", recoveredCheckout: true, checkoutSessionId: "checkout", checkoutConversationId: "chat" } });
  assert.equal(calls.length, 0);
  assert.match(welcome.agentMessage, /Diego/);
  assert.equal(welcome.agentMessage.split("Zyon").length, 2);
  assert.ok(welcome.blocks.some(b => b.type === "buyer_hub_actions"));
  const message = "meu carrinho";
  const cart = await adapter.respondStore({ merchantId: "shop", buyer, state: welcome.state, message,
    action: resolveMetaStoreTextAction(message, welcome.state) });
  assert.deepEqual(calls.map(c => [c.cart_id, c.ui_action]), [["cart", { tool: "get_cart", args: {} }]]);
  assert.equal(cart.state.checkoutSessionId, "checkout");
  const shown = presentMetaUi(buildMetaUiView(cart), "cart");
  assert.match(JSON.stringify(shown.messages), /Mouse/);
  assert.doesNotMatch(JSON.stringify(shown.messages), /segundo assistente|bem-vindo/);
});

test("cart shortcuts are complete requests, never inferred from a mutation or pending answer", () => {
  for (const text of ["Meu carrinho", "🛒 Meu carrinho", "carrinho", "Ver meu carrinho!", "quero ver o meu carrinho", "Ver carrinho"])
    assert.deepEqual(resolveMetaStoreTextAction(text, state()), { kind: "tool", tool: "get_cart", args: {} }, text);
  for (const text of ["limpar meu carrinho", "não quero ver meu carrinho", "adicionar ao meu carrinho"])
    assert.equal(resolveMetaStoreTextAction(text, state()), undefined);
  assert.equal(resolveMetaStoreTextAction("meu carrinho", { ...state(), expectsFreeInput: true }), undefined);
});

test("Meu carrinho as the first turn shows an empty cart without a second introduction or checkout", async () => {
  const message = "meu carrinho";
  const current = state();
  const adapter = new CheckoutWhatsAppConversationAdapter({} as any, {} as any,
    { execute: async (input: any) => {
      assert.deepEqual(input.ui_action, { tool: "get_cart", args: {} });
      return { message: "Seu carrinho", blocks: [{ type: "cart_summary", data: { items: [], total: 0 } }], suggested_next: [] };
    } } as any, { executeForMerchant: async () => ({ name: "Athom", agentName: "Zyon" }) } as any);
  const result = await adapter.respondStore({ merchantId: "shop", buyer, state: current, message,
    action: resolveMetaStoreTextAction(message, current) });
  assert.equal(result.agentMessage, "Seu carrinho");
  const shown = presentMetaUi(buildMetaUiView(result), "empty");
  assert.match(JSON.stringify(shown.messages), /carrinho está vazio/);
  assert.doesNotMatch(JSON.stringify(shown.messages), /Finalizar pedido|bem-vindo|Segue um exemplo/);
});
