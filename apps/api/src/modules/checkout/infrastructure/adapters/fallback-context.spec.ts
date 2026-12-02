import assert from "node:assert/strict";
import test from "node:test";
import { generateSalesReply } from "@zyon/conversation-engine";
import { DeterministicConversationAdapter } from "./deterministic-conversation.adapter.js";
import { OpenAiConversationAdapter } from "./openai-conversation.adapter.js";
import { LangGraphConversationAdapter } from "./langgraph-conversation.adapter.js";
import { InMemoryCheckoutRepository } from "../repositories/in-memory-checkout.repository.js";
import { checkoutSession } from "../../__tests__/checkout-test-fixtures.js";
import { localCheckoutScope } from "../../__tests__/local-checkout-scope.fixture.js";
import { createSendChatUseCase } from "../../application/use-cases/send-chat-message.fixture.js";
import { CheckoutCustomerService } from "../../application/services/checkout-customer.service.js";
import { CheckoutShippingService } from "../../application/services/checkout-shipping.service.js";
import { CheckoutOfferService } from "../../application/services/checkout-offer.service.js";

const paymentGuidance = "Vamos finalizar seu pedido. Escolha uma das formas de pagamento disponíveis.";
const generationWire = (message: string) => ({ choices: [{ finish_reason: "stop", message: {
  content: JSON.stringify({ schemaVersion: 1, message }),
} }], usage: { prompt_tokens: 4, completion_tokens: 4, total_tokens: 8 } });

test("FBC-04 actual conversation adapters remain offline when no provider is configured", async () => {
  assert.equal(process.env.DEEPSEEK_API_KEY, undefined);
  assert.equal(process.env.OPENAI_API_KEY, undefined);
  assert.equal(process.env.OPENROUTER_API_KEY, undefined);
  let attempts = 0;
  const transport: typeof fetch = async () => { attempts++; throw Error("unexpected_transport"); };
  for (const adapter of [new DeterministicConversationAdapter(), new OpenAiConversationAdapter(undefined, transport),
    new LangGraphConversationAdapter(undefined, transport)]) {
    const input = { userMessage: "Obrigado", brandVoice: "consultative" as const, stage: "payment" as const,
      merchantId: "mrc_1", sessionId: "chk_1" };
    assert.equal((await adapter.reply(input)).message, paymentGuidance);
    assert.equal((await adapter.reply({ ...input, stage: "shipping", missingFields: ["CEP"],
      userMessage: "Entregam em todo o Brasil?" })).message, "Para calcular o frete, pode informar o CEP da entrega?");
  }
  assert.equal(attempts, 0);
});

test("FBC-04 shared sales provider failure keeps payment guidance without retry", async () => {
  let attempts = 0, reviews = 0;
  const result = await generateSalesReply({ userMessage: "Obrigado", stage: "payment", brandVoice: "consultative",
    provider: "openai_chat", apiKey: "synthetic-test", fetchFn: async () => { attempts++; return new Response("", { status: 429 }); },
    review: { context: { schemaVersion: 1, scope: "checkout", kind: "reply", merchantId: "m", sessionId: "s",
      contextVersion: "native-test", userRequest: "Obrigado", policy: {}, facts: [] },
    complete: async () => { reviews++; return { allowed: false, reviewId: "human-labelled-rejection" }; } },
  });
  assert.equal(result.message, paymentGuidance); assert.equal(attempts, 1); assert.equal(reviews, 0);
});

test("FBC-04 shared sales human-labelled rejection never releases the completion claim", async () => {
  let attempts = 0, reviews = 0;
  const candidate = "Seu pedido está confirmado e o código foi reenviado.";
  const result = await generateSalesReply({ userMessage: "Obrigado", stage: "payment", brandVoice: "consultative",
    provider: "openai_chat", apiKey: "synthetic-test", fetchFn: async () => { attempts++; return Response.json(generationWire(candidate)); },
    review: { context: { schemaVersion: 1, scope: "checkout", kind: "reply", merchantId: "m", sessionId: "s",
      contextVersion: "native-test", userRequest: "Obrigado", policy: {}, facts: [] },
    complete: async input => { reviews++; assert.equal(input.candidate, candidate);
      return { allowed: false, reviewId: "human-labelled-rejection" }; } },
  });
  assert.equal(result.message, paymentGuidance); assert.equal(attempts, 1); assert.equal(reviews, 1);
});

test("FBC-04 actual OpenAI adapter rejected contextual candidate falls back once", async t => {
  const key = process.env.DEEPSEEK_API_KEY, base = process.env.DEEPSEEK_BASE_URL;
  t.after(() => {
    if (key === undefined) delete process.env.DEEPSEEK_API_KEY; else process.env.DEEPSEEK_API_KEY = key;
    if (base === undefined) delete process.env.DEEPSEEK_BASE_URL; else process.env.DEEPSEEK_BASE_URL = base;
  });
  process.env.DEEPSEEK_API_KEY = "synthetic-test";
  process.env.DEEPSEEK_BASE_URL = "https://provider.invalid/v1";
  const requests: any[] = [], candidate = "Seu pedido está confirmado.";
  const adapter = new OpenAiConversationAdapter(undefined, async (_url, init) => {
    const request = JSON.parse(String(init?.body)); requests.push(request);
    if (requests.length === 1) return Response.json(generationWire(candidate));
    const context = JSON.parse(request.messages[1].content);
    assert.equal(context.candidate, candidate);
    assert.equal(context.userRequest, "Obrigado");
    assert.equal(context.facts[0].value.stage, "payment");
    return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ schemaVersion: 1,
      reviewId: context.reviewId, verdict: "REJECT", confidence: 1, reason: "UNSUPPORTED_CLAIM", claims: [] }) } }],
      usage: { prompt_tokens: 4, completion_tokens: 4, total_tokens: 8 } });
  });
  const result = await adapter.reply({ merchantId: "mrc_1", sessionId: "chk_1", stage: "payment", userMessage: "Obrigado", brandVoice: "consultative" });
  assert.equal(result.message, paymentGuidance);
  assert.equal(requests.length, 2);
});

test("FBC-05 actual checkout thanks preserves unpaid session and dispatches no payment", async () => {
  for (const userMessage of ["Obrigado", "Obrigada", "Ainda não paguei, obrigado"]) {
    const sessions = new InMemoryCheckoutRepository();
    const original = checkoutSession({ cohort: "holdout", customer: {
      fullName: "Fixture Buyer", email: "buyer@example.test", phone: "11987654321", email_verified: true,
      address_verified: true, address: { zip: "01310100", street: "Avenida Paulista", city: "São Paulo", state: "SP", number: "100", complement: "" },
    } });
    await sessions.saveSession(original);
    const customer = new CheckoutCustomerService(sessions);
    let paymentDispatches = 0;
    const useCase = createSendChatUseCase(sessions, { customerService: customer,
      shippingService: new CheckoutShippingService(sessions, customer, undefined, undefined, undefined, localCheckoutScope(sessions)),
      offerService: new CheckoutOfferService(sessions), conversation: new DeterministicConversationAdapter(),
      createPaymentIntent: { execute: async () => { paymentDispatches++; throw Error("unexpected_payment_dispatch"); } } as never,
    });
    const response = await useCase.execute({ merchant_id: original.merchantId, session_id: original.sessionId,
      conversation_id: original.conversationId, user_message: userMessage });
    assert.equal(response.stage, "payment"); assert.deepEqual(response.missing_fields, ["forma de pagamento"]);
    assert.equal(response.message, paymentGuidance);
    const persisted = await sessions.getSession(original.merchantId, original.sessionId);
    assert.ok(persisted);
    assert.equal(persisted.paymentMethod, undefined);
    assert.deepEqual(persisted.customer, original.customer);
    assert.deepEqual(persisted.cart, original.cart);
    assert.equal(persisted.chatHistory.at(-1)?.text, paymentGuidance);
    assert.equal(persisted.chatHistory.at(-2)?.text, userMessage);
    assert.equal(paymentDispatches, 0);
  }
});

test("FBC-04 configured LangGraph rejection retains every native step without repeating effects", async t => {
  const key = process.env.OPENROUTER_API_KEY, base = process.env.OPENROUTER_BASE_URL;
  t.after(() => {
    if (key === undefined) delete process.env.OPENROUTER_API_KEY; else process.env.OPENROUTER_API_KEY = key;
    if (base === undefined) delete process.env.OPENROUTER_BASE_URL; else process.env.OPENROUTER_BASE_URL = base;
  });
  process.env.OPENROUTER_API_KEY = "synthetic-test"; process.env.OPENROUTER_BASE_URL = "https://provider.invalid/v1";
  const cases = [
    { stage: "payment_pending" as const, missingFields: [], expected: "Acompanhe a confirmação do pagamento no checkout." },
    { stage: "payment" as const, missingFields: [], expected: paymentGuidance },
    { stage: "completed" as const, missingFields: [], expected: "Confira o status e os detalhes do pedido no checkout." },
    { stage: "shipping" as const, missingFields: ["CEP"], expected: "Para calcular o frete, pode informar o CEP da entrega?" },
    { stage: "data_collection" as const, missingFields: ["código de verificação"], expected: "Informe o código de 6 dígitos, caso tenha recebido um por e-mail." },
  ];
  for (const { expected, ...context } of cases) {
    let calls = 0, effects = 0;
    const candidate = "Pagamento aprovado e entrega agendada.";
    const adapter = new LangGraphConversationAdapter({ applyDiscount: async () => { effects++; throw Error("unexpected_action"); } },
      async (_url, init) => {
        calls++;
        const request = JSON.parse(String(init?.body));
        if (calls === 1) return Response.json(generationWire(candidate));
        assert.equal(calls, 2, "one generation and one review, with no retries");
        const review = JSON.parse(request.messages[1].content);
        assert.equal(review.candidate, candidate); assert.equal(review.facts[0].value.stage, context.stage);
        return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ schemaVersion: 1,
          reviewId: review.reviewId, verdict: "REJECT", confidence: 1, reason: "UNSUPPORTED_CLAIM", claims: [] }) } }],
          usage: { prompt_tokens: 4, completion_tokens: 4, total_tokens: 8 } });
      });
    const result = await adapter.reply({ ...context, merchantId: "m", sessionId: "s", userMessage: "Posso fechar esta tela?", brandVoice: "consultative" });
    assert.equal(result.message, expected); assert.equal(calls, 2); assert.equal(effects, 0);
  }
});

test("FBC-04 configured LangGraph preserves the exact contextually admitted candidate", async t => {
  const key = process.env.OPENROUTER_API_KEY;
  t.after(() => { if (key === undefined) delete process.env.OPENROUTER_API_KEY; else process.env.OPENROUTER_API_KEY = key; });
  process.env.OPENROUTER_API_KEY = "synthetic-test";
  let calls = 0, effects = 0;
  const candidate = "Confira o status do pedido na tela de pagamento.";
  const adapter = new LangGraphConversationAdapter({ applyDiscount: async () => { effects++; throw Error("unexpected_action"); } },
    async (_url, init) => {
      calls++;
      if (calls === 1) return Response.json(generationWire(candidate));
      assert.equal(calls, 2);
      const review = JSON.parse(JSON.parse(String(init?.body)).messages[1].content);
      assert.equal(review.candidate, candidate); assert.equal(review.facts[0].value.stage, "payment_pending");
      return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ schemaVersion: 1,
        reviewId: review.reviewId, verdict: "ALLOW", confidence: 1, reason: "SUPPORTED", claims: [] }) } }],
        usage: { prompt_tokens: 4, completion_tokens: 4, total_tokens: 8 } });
    });
  const result = await adapter.reply({ stage: "payment_pending", merchantId: "m", sessionId: "s", userMessage: "Onde vejo o status?", brandVoice: "consultative" });
  assert.equal(result.message, candidate); assert.equal(calls, 2); assert.equal(effects, 0);
});

test("FBC-04 configured LangGraph invalid generation and provider failure keep native context", async t => {
  const key = process.env.OPENROUTER_API_KEY;
  t.after(() => { if (key === undefined) delete process.env.OPENROUTER_API_KEY; else process.env.OPENROUTER_API_KEY = key; });
  process.env.OPENROUTER_API_KEY = "synthetic-test";
  for (const fail of [false, true]) {
    let calls = 0, effects = 0;
    const adapter = new LangGraphConversationAdapter({ applyDiscount: async () => { effects++; throw Error("unexpected_action"); } }, async () => {
      calls++;
      if (fail) return new Response("", { status: 503 });
      const wire = generationWire("Pagamento aprovado."); wire.choices[0]!.finish_reason = "length";
      return Response.json(wire);
    });
    const result = await adapter.reply({ stage: "payment_pending", merchantId: "m", sessionId: "s", userMessage: "Meu pedido?", brandVoice: "consultative" });
    assert.equal(result.message, "Acompanhe a confirmação do pagamento no checkout.");
    assert.equal(calls, 1); assert.equal(effects, 0);
  }
});
