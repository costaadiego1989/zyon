import test from "node:test";
import assert from "node:assert/strict";
import { CheckoutWhatsAppConversationAdapter } from "../../whatsapp-channel/infrastructure/adapters/checkout-whatsapp-conversation.adapter.js";
import { buildMetaUiView, presentMetaUi } from "../../whatsapp-channel/domain/ui/meta-ui-renderer.js";
import { EmbedTokenService } from "../../embed/domain/embed-token.service.js";
import { checkoutSession, testCart } from "../__tests__/checkout-test-fixtures.js";
import { CheckoutConversionService } from "../application/services/checkout-conversion.service.js";
import { getConversionPolicy } from "../../checkout-settings/domain/entities/checkout-settings.entity.js";
import type { WhatsAppConversationState } from "../../whatsapp-channel/domain/ui/meta-ui.types.js";

test("T27-resumo nativo mantém valores da vitrine, ações autenticadas e Pix durante falhas", async (t) => {
  const session = checkoutSession({ persistenceVersion: 1, customer: {
    email: "buyer@example.invalid", email_verified: true, phone_verified: true, phone: "5511999999999",
  }, cart: testCart({ cart_ref: "cart", items: [
    { name: "Kit", product_id: "p1", sku: "kit", quantity: 1, price: 200 },
    { name: "Capa", product_id: "p2", sku: "capa", quantity: 1, price: 100 },
  ] }) });
  const policy = getConversionPolicy({}, "whatsapp");
  policy.features.shipping = policy.features.payment = policy.features.reviews = policy.features.coupon = true;
  const action = { offerId: "a".repeat(64), kind: "coupon", code: "SOL", benefit: "5%", revision: "1" };
  const evaluator = new CheckoutConversionService({ get: async () => ({ conversion: { storefront: policy, whatsapp: policy } }) }, {
    read: async () => ({
      shipping: { state: "pending", minimumCents: 35000, eligibleCents: 30000, gapCents: 5000 },
      payment: ["Pix à vista"], candidates: [{ eligible: true, available: true, marginAllowed: true, action }],
      reviews: [{ merchantId: session.merchantId, productId: "p2", approved: true, verified: true, orderId: "o",
        moderationStatus: null, body: "Ótima proteção" }],
    }),
  } as never);
  const storefront = await evaluator.evaluate({ ...session, channel: "storefront", revision: "1" });
  assert.equal(storefront?.shipping?.gapCents, 5000);
  const respond = t.mock.fn(async () => ({ decision: "decline" }));
  const adapter = new CheckoutWhatsAppConversationAdapter({} as never, { getSession: async () => session } as never,
    {} as never, { executeForMerchant: async () => ({ name: "Loja" }) } as never, undefined,
    new EmbedTokenService({ value: Buffer.alloc(32, 7) }));
  Object.assign(adapter, { conversion: evaluator, conversionResponses: { respond },
    prisma: { paymentIntent: { findFirst: async () => null }, completedOrder: { findFirst: async () => null } } });
  const state: WhatsAppConversationState = { version: 1, revision: "turn", page: 0, previousViews: [],
    stage: "checkout", conversationId: "cart", checkoutSessionId: session.sessionId, history: [] };
  const render = async () => buildMetaUiView(await adapter["checkoutUi"]({
    message: "Confira seu pedido.", blocks: [
      { type: "checkout_summary", data: { items: session.cart.items, totals: { subtotal: 300, total: 335 } } },
      { type: "payment_methods", data: { methods: [{ key: "pix", label: "Pix" }] } },
      { type: "payment_method_switch", data: { methods: [{ key: "pix", label: "Pix" }] } },
    ],
  }, state, "Loja", "Resumo", session.merchantId));
  const view = await render();
  assert.match(view.body, /50,00.*frete/);
  assert.ok(view.body.includes(storefront!.payment![0]!));
  assert.match(view.body, /Capa.*Ótima proteção/);
  assert.ok(view.choices.some(c => c.label === "Aplicar cupom"));
  const presentation = presentMetaUi(view, "turn");
  const decline = Object.entries(presentation.selections).find(([, a]) =>
    a.kind === "tool" && a.tool === "checkout_conversion" && a.args.decision === "decline");
  assert.ok(decline);
  assert.match(decline[0], /^zyon:[0-9a-f]{32}$/);
  assert.equal(respond.mock.callCount(), 0);
  await adapter.respondStore({ state, merchantId: session.merchantId, action: decline[1], message: "Agora não",
    buyer: { globalUserId: session.globalUserId, phone: session.customer!.phone! } });
  assert.equal(respond.mock.callCount(), 1);
  Object.assign(adapter, { conversion: { evaluate: async () => { throw new Error("offline"); } } });
  const fallback = await render();
  assert.ok(fallback.choices.some(c => c.label === "Pix"));
  assert.ok(!fallback.choices.some(c => c.label === "Aplicar cupom"));
});
