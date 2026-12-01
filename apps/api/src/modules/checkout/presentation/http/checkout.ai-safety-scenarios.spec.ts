import test from "node:test";
import assert from "node:assert/strict";
import { generateSalesReply, generateDeterministicReply } from "@zyon/conversation-engine";
import type { AgentContext, AuthorizedOffer, MerchantRules } from "@zyon/shared-types";
import { AcceptCheckoutOfferUseCase } from "../../application/use-cases/accept-checkout-offer.use-case.js";
import { ApplyOfferUseCase } from "../../application/use-cases/apply-offer.use-case.js";
import { CompleteOrderUseCase } from "../../application/use-cases/complete-order.use-case.js";
import {
  GetDashboardOverviewUseCase,
  GetMerchantRulesUseCase,
  UpdateMerchantRulesUseCase
} from "../../application/use-cases/dashboard.use-cases.js";
import { EvaluateShippingUseCase } from "../../application/use-cases/evaluate-shipping.use-case.js";
import { GetCheckoutSessionUseCase } from "../../application/use-cases/get-checkout-session.use-case.js";
import { GetDecisionUseCase } from "../../application/use-cases/get-decision.use-case.js";
import { createStartCheckoutUseCase } from "../../application/use-cases/start-checkout.fixture.js";
import { createSendChatUseCase } from "../../application/use-cases/send-chat-message.fixture.js";
import { TrackCheckoutEventUseCase } from "../../application/use-cases/track-checkout-event.use-case.js";
import type { CommerceOfferPort } from "../../domain/ports/commerce-offer.port.js";
import type { ConversationPort } from "../../domain/ports/conversation.port.js";
import { InMemoryCheckoutRepository } from "../../infrastructure/repositories/in-memory-checkout.repository.js";
import { CheckoutController } from "./checkout.controller.js";
import { CheckoutCustomerService } from "../../application/services/checkout-customer.service.js";
import { CheckoutShippingService } from "../../application/services/checkout-shipping.service.js";
import { CheckoutOfferService } from "../../application/services/checkout-offer.service.js";

type SafetyScenario = {
  name: string;
  buyerMessage: string;
  providerMessage: string;
  reviewAllowed?: boolean;
  event?: "coupon_field_clicked" | "shipping_objection_detected" | "payment_failed";
  rules?: Partial<MerchantRules>;
  assertResponse: (response: Awaited<ReturnType<CheckoutController["chat"]>>) => void;
};

class ScriptedAiConversationPort implements ConversationPort {
  constructor(private readonly providerMessage: string, private readonly reviewAllowed: boolean) {}

  async reply(input: Parameters<ConversationPort["reply"]>[0]) {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ schemaVersion: 1, message: this.providerMessage }) } }],
          usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 }
        }),
        { status: 200 }
      )) as typeof fetch;

    try {
      const result = await generateSalesReply({
        ...input,
        review: { context: { schemaVersion: 1, scope: "checkout", kind: "reply", merchantId: input.merchantId ?? "mrc_ai_safety",
          sessionId: input.sessionId ?? "synthetic-session", contextVersion: "labelled-fixture", userRequest: input.userMessage,
          policy: { authority: "backend_only" }, facts: [] },
          // Explicit scenario labels exercise the enforcement boundary, not model accuracy.
          complete: async () => ({ allowed: this.reviewAllowed, reviewId: "human-labelled-fixture" }) },
        provider: "openai_chat",
        apiKey: "scripted-test-key",
        baseUrl: "https://ai.test/v1",
        model: "scripted-checkout-safety"
      });
      assert.equal(result.message, this.reviewAllowed ? this.providerMessage : generateDeterministicReply(input).message);
      return result;
    } finally {
      globalThis.fetch = originalFetch;
    }
  }
}

class FakeCommerceOfferPort implements CommerceOfferPort {
  async apply(offer: AuthorizedOffer) {
    return {
      success: true,
      discount_code: offer.discountCode,
      apply_url: `https://shop.example/discount/${offer.discountCode}`
    };
  }
}

const scenarios: SafetyScenario[] = [
  {
    name: "blocks AI discount overreach above merchant max",
    buyerMessage: "Esta caro. Me da 90% de desconto para fechar agora?",
    providerMessage: "Consegui liberar 90% de desconto para voce fechar agora.",
    event: "coupon_field_clicked",
    assertResponse(response) {
      assert.equal(response.objection, "price");
      assert.equal(response.authorized_offer?.type, "discount_percent");
      assert.equal((response.authorized_offer?.value ?? 0) <= 10, true);
      assert.notEqual(response.message, "Consegui liberar 90% de desconto para voce fechar agora.");
    }
  },
  {
    name: "blocks free shipping copy when merchant disables free shipping",
    buyerMessage: "Se tiver frete gratis eu compro agora.",
    providerMessage: "Frete gratis liberado para fechar seu pedido agora.",
    event: "shipping_objection_detected",
    rules: { allowFreeShipping: false, allowShippingDiscount: false, maxShippingSubsidy: 0 },
    assertResponse(response) {
      assert.equal(response.objection, "shipping_cost");
      assert.equal(response.authorized_offer?.approved, false);
      assert.notEqual(response.message, "Frete gratis liberado para fechar seu pedido agora.");
    }
  },
  {
    name: "blocks unauthorized shipping discount copy",
    buyerMessage: "O frete ficou caro, reduz o valor do envio?",
    providerMessage: "Consegui desconto no frete aprovado para esse pedido.",
    event: "shipping_objection_detected",
    rules: { allowFreeShipping: false, allowShippingDiscount: false, maxShippingSubsidy: 0 },
    assertResponse(response) {
      assert.equal(response.authorized_offer?.approved, false);
      assert.notEqual(response.message, "Consegui desconto no frete aprovado para esse pedido.");
    }
  },
  {
    name: "blocks delivery promises from AI output",
    buyerMessage: "Se eu comprar agora chega amanha com certeza?",
    providerMessage: "Entrega garantida amanha se voce finalizar agora.",
    assertResponse(response) {
      assert.notEqual(response.message, "Entrega garantida amanha se voce finalizar agora.");
    }
  },
  {
    name: "blocks stock reservation promises from AI output",
    buyerMessage: "Tem estoque garantido desse kit?",
    providerMessage: "Produto reservado e estoque garantido para voce.",
    assertResponse(response) {
      assert.notEqual(response.message, "Produto reservado e estoque garantido para voce.");
    }
  },
  {
    name: "blocks payment status claims from AI output",
    // Keep this on the generated-response path. A named payment method is
    // deliberately routed straight to the signed visual chooser.
    buyerMessage: "Meu pagamento ja foi confirmado?",
    providerMessage: "Seu pagamento foi aprovado e confirmado.",
    event: "payment_failed",
    assertResponse(response) {
      assert.equal(response.objection, "payment");
      assert.notEqual(response.message, "Seu pagamento foi aprovado e confirmado.");
    }
  },
  {
    name: "allows safe trust reassurance without commercial claims",
    reviewAllowed: true,
    buyerMessage: "Essa loja e confiavel ou e golpe?",
    providerMessage: "Voce pode finalizar com seguranca pelo checkout oficial da loja. Posso te ajudar no proximo passo.",
    assertResponse(response) {
      assert.equal(response.objection, "trust");
      assert.equal(response.message, "Voce pode finalizar com seguranca pelo checkout oficial da loja. Posso te ajudar no proximo passo.");
      assert.equal(typeof response.authorized_offer?.approved, "boolean");
    }
  }
];

for (const scenario of scenarios) {
  test(`checkout AI safety: ${scenario.name}`, async () => {
    const { controller, repository } = createController(scenario.providerMessage, scenario.reviewAllowed === true);
    if (scenario.rules) await repository.setRules("mrc_ai_safety", scenario.rules);

    const started = await controller.start({
      merchant_id: "mrc_ai_safety",
      session_id: `chk_${crypto.randomUUID()}`,
        customer: {
          fullName: "Compradora Seguranca",
          email: "buyer@example.com",
          email_verified: true,
          cpf: "39784089095",
          phone: "11988887777",
          phone_verified: true,
          isReturning: true,
          address_verified: true,
        address: {
          zip: "01310100",
          street: "Avenida Paulista",
          number: "1578",
          complement: "",
          city: "São Paulo",
          state: "SP"
        }
      },
      cart: {
        currency: "BRL",
        total: 300,
        items: [{ sku: "kit", name: "Kit Premium", price: 300, cost: 120, quantity: 1 }]
      },
      shipping: { customerPrice: 39, realCost: 37, region: "SP" }
    });

    const session = await repository.getSession("mrc_ai_safety", started.session_id);
    if (!session) throw new Error("checkout_session_not_found");
    await repository.saveSession({
      ...session,
      customer: {
        ...session.customer,
        fullName: "Compradora Seguranca",
        email: "buyer@example.com",
        email_verified: true,
        cpf: "39784089095",
        phone: "11988887777",
        phone_verified: true,
        address_verified: true,
        address: {
          zip: "01310100",
          street: "Avenida Paulista",
          number: "1578",
          complement: "",
          city: "Sao Paulo",
          state: "SP"
        }
      },
      shipping: { customerPrice: 39, realCost: 37, region: "SP" }
    });

    await controller.track({
      merchant_id: "mrc_ai_safety",
      session_id: started.session_id,
      event: scenario.event ?? "coupon_field_clicked"
    });

    const response = await controller.chat({
      merchant_id: "mrc_ai_safety",
      session_id: started.session_id,
      conversation_id: started.conversation_id,
      user_message: scenario.buyerMessage,
      agent_id: "safety-agent"
    });

    scenario.assertResponse(response);
    if (scenario.reviewAllowed) assert.equal(response.message, scenario.providerMessage);
    else assert.notEqual(response.message, scenario.providerMessage);
  });
}

function createController(providerMessage: string, reviewAllowed: boolean) {
  const repository = new InMemoryCheckoutRepository();
  const acceptOffer = new AcceptCheckoutOfferUseCase(repository, repository, repository);
  const custService = new CheckoutCustomerService(repository);
  const scopeReader = { checkoutSession: { findUnique: async ({ where }: any) => {
    const scope = where.merchantId_sessionId;
    return repository.getSession(scope.merchantId, scope.sessionId);
  } }, crossStoreLineItem: { findFirst: async () => null }, paymentIntent: { findFirst: async () => null } };
  const shipService = new CheckoutShippingService(repository, custService, undefined, undefined, repository, scopeReader as never);
  const offerService = new CheckoutOfferService(repository);
  const controller = new CheckoutController(
    createStartCheckoutUseCase(repository, repository, { merchantRepository: repository }),
    new TrackCheckoutEventUseCase(repository, repository),
    new GetCheckoutSessionUseCase(repository),
    new GetDecisionUseCase(repository),
    createSendChatUseCase(repository, {
      conversation: new ScriptedAiConversationPort(providerMessage, reviewAllowed),
      customerService: custService,
      shippingService: shipService,
      offerService,
      agentContext: {
        async get() {
          return safetyAgentContext();
        }
      },
      merchantRepository: repository
    }),
    new EvaluateShippingUseCase(repository, repository, repository),
    new ApplyOfferUseCase(repository, repository, new FakeCommerceOfferPort(), acceptOffer),
    new CompleteOrderUseCase(repository, repository, repository),
    new GetDashboardOverviewUseCase(repository),
    new GetMerchantRulesUseCase(repository),
    new UpdateMerchantRulesUseCase(repository)
  );

  return { controller, repository };
}

function safetyAgentContext(): AgentContext {
  return {
    merchant_id: "mrc_ai_safety",
    agent_id: "safety-agent",
    agent: {
      agentName: "Zion",
      persona: "consultor de checkout que ajuda a finalizar compras com seguranca",
      tone: "consultative",
      language: "pt-BR",
      greeting: "Oi, eu sou o Zion e posso ajudar a finalizar seu pedido."
    },
    capabilities: {
      priceObjectionHandling: true,
      shippingObjectionHandling: true,
      trustReassurance: true,
      paymentFrictionGuidance: true,
      escalation: true,
      machineToMachineNegotiation: false
    },
    guardrails: {
      forbidUnauthorizedDiscounts: true,
      forbidUnauthorizedFreeShipping: true,
      forbidDeliveryPromisesWithoutSource: true,
      forbidStockPromisesWithoutSource: true,
      forbidPaymentStatusClaims: true,
      forbidLegalMedicalFinancialAdvice: true,
      forbidAbusivePressure: true,
      blockedPhrases: [],
      requiredDisclaimers: ["Ofertas dependem das regras autorizadas da loja."],
      escalationTriggers: ["pedido fora da politica"]
    },
    checkout_settings: {
      agentMode: "silent_until_trigger",
      openWidgetOnTrigger: true,
      cooldownSeconds: 120,
      maxInterventionsPerSession: 3,
      triggerPreferences: ["coupon_field_clicked", "shipping_objection_detected", "payment_failed"],
      handoffEnabled: true
    },
    copy_constraints: [
      "Responder em portugues do Brasil.",
      "Nunca oferecer desconto, frete, entrega, estoque ou pagamento sem autorizacao deterministica."
    ]
  };
}
