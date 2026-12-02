import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { OpenAiConversationAdapter } from "./openai-conversation.adapter.js";
import { LangGraphConversationAdapter } from "./langgraph-conversation.adapter.js";
import { DeterministicConversationAdapter } from "./deterministic-conversation.adapter.js";
import { ChatLlmGatewayService } from "../../application/services/chat-llm-gateway.service.js";
import { ChatToolExecutorService } from "../../application/services/chat-tool-executor.service.js";
import { InMemoryCheckoutRepository } from "../repositories/in-memory-checkout.repository.js";
import { CheckoutCustomerService } from "../../application/services/checkout-customer.service.js";
import { CheckoutShippingService } from "../../application/services/checkout-shipping.service.js";
import { CheckoutOfferService } from "../../application/services/checkout-offer.service.js";
import { createSendChatUseCase } from "../../application/use-cases/send-chat-message.fixture.js";
import { checkoutSession } from "../../__tests__/checkout-test-fixtures.js";
import { localCheckoutScope } from "../../__tests__/local-checkout-scope.fixture.js";

const candidate = "Confira as informações do seu pedido.";
const request = "Não é o frete; o montante não cabe no orçamento.";
function configure(t: TestContext) {
  const values = { DEEPSEEK_API_KEY: "synthetic", DEEPSEEK_BASE_URL: "https://provider.invalid/v1",
    OPENROUTER_API_KEY: "synthetic", OPENROUTER_BASE_URL: "https://provider.invalid/v1", CHECKOUT_LLM_PROVIDER: "deepseek" };
  const before = Object.keys(values).map(key => [key, process.env[key]] as const);
  t.after(() => { for (const [key, value] of before) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } });
  Object.assign(process.env, values);
}
function humanLabelled(category: string | undefined, confidence = 1, verdict = "ALLOW") {
  const calls: any[] = [];
  const transport: typeof fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body)); calls.push(body);
    assert.ok(calls.length <= 2, "no classifier request or provider retry");
    let content: unknown = { schemaVersion: 1, message: candidate };
    if (calls.length === 2) {
      const review = JSON.parse(body.messages[1].content);
      assert.equal(review.userRequest, request); assert.equal(review.candidate, candidate);
      assert.equal(review.policy.assessBuyerObjection, true);
      assert.equal(review.facts[0].merchantId, "mrc_1"); assert.equal(review.facts[0].sessionId, "chk_1");
      content = { schemaVersion: 1, reviewId: review.reviewId, verdict, confidence: 1,
        reason: verdict === "ALLOW" ? "SUPPORTED" : "UNSUPPORTED_CLAIM", claims: [],
        ...(category === undefined ? {} : { buyerObjectionAssessment: { category, confidence } }) };
    }
    return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(content) } }],
      usage: { prompt_tokens: 4, completion_tokens: 4, total_tokens: 8 } });
  };
  return { calls, transport };
}

for (const name of ["openai", "langgraph"]) test(`OBC-05 ${name} actual adapter exposes only its admitted category`, async t => {
  configure(t);
  for (const category of ["shipping_cost", "price", "trust", "payment", "unknown"]) {
    const labelled = humanLabelled(category); let effects = 0;
    const adapter = name === "openai" ? new OpenAiConversationAdapter(undefined, labelled.transport)
      : new LangGraphConversationAdapter({ applyDiscount: async () => { effects++; throw Error("unexpected_action"); } }, labelled.transport);
    const result = await adapter.reply({ merchantId: "mrc_1", sessionId: "chk_1", userMessage: request, stage: "payment", brandVoice: "consultative" });
    assert.equal(result.message, candidate); assert.equal(result.objection, category);
    assert.equal(labelled.calls.length, 2); assert.equal(effects, 0);
  }
});

test("OBC-05 optional or rejected adapter assessment retains unknown and native context", async t => {
  configure(t);
  for (const name of ["openai", "langgraph"]) for (const item of [
    { category: undefined, confidence: 1, verdict: "ALLOW" },
    { category: "price", confidence: 0.89, verdict: "ALLOW" },
    { category: "price", confidence: 1, verdict: "REJECT" },
  ]) {
    const labelled = humanLabelled(item.category, item.confidence, item.verdict);
    const adapter = name === "openai" ? new OpenAiConversationAdapter(undefined, labelled.transport) : new LangGraphConversationAdapter(undefined, labelled.transport);
    const result = await adapter.reply({ merchantId: "mrc_1", sessionId: "chk_1", userMessage: request, stage: "payment", brandVoice: "consultative" });
    assert.equal(result.objection, "unknown"); assert.equal(labelled.calls.length, 2);
    assert.equal(result.message, item.verdict === "ALLOW" ? candidate : "Vamos finalizar seu pedido. Escolha uma das formas de pagamento disponíveis.");
  }
});

test("OBC-06 actual normal checkout preserves reviewed metadata without a financial or customer grant", async t => {
  configure(t);
  const scenarios = [
    ...["shipping_cost", "price", "trust", "payment", "unknown"].map(category => ({ name: `admitted ${category}`,
      category, confidence: 1, verdict: "ALLOW", expected: category })),
    { name: "absent assessment", category: undefined, confidence: 1, verdict: "ALLOW", expected: "unknown" },
    { name: "uncertain assessment", category: "price", confidence: 0.89, verdict: "ALLOW", expected: "unknown" },
    { name: "rejected candidate", category: "price", confidence: 1, verdict: "REJECT", expected: "unknown" },
  ];
  for (const { name, category, confidence, verdict, expected } of scenarios) await t.test(name, async child => {
    const sessions = new InMemoryCheckoutRepository();
    sessions.setRules("mrc_1", { maxDiscountPercent: 0, minimumMarginPercent: 100, allowFreeShipping: false, allowShippingDiscount: false });
    const original = checkoutSession({ cohort: "treatment", customer: { fullName: "Fixture Buyer", email: "buyer@example.test",
      phone: "11987654321", email_verified: true, address_verified: true,
      address: { zip: "01310100", street: "Avenida Paulista", city: "São Paulo", state: "SP", number: "100", complement: "" } } });
    await sessions.saveSession(original);
    const customer = new CheckoutCustomerService(sessions), labelled = humanLabelled(category, confidence, verdict);
    let effects = 0, payments = 0;
    const executor = new ChatToolExecutorService();
    child.mock.method(executor, "executeToolCalls", async () => { effects++; throw Error("unexpected_tool_action"); });
    const useCase = createSendChatUseCase(sessions, { customerService: customer, merchantRepository: sessions,
      shippingService: new CheckoutShippingService(sessions, customer, undefined, undefined, undefined, localCheckoutScope(sessions)),
      offerService: new CheckoutOfferService(sessions), conversation: new DeterministicConversationAdapter(),
      chatLlmGateway: new ChatLlmGatewayService(labelled.transport), chatToolExecutor: executor,
      createPaymentIntent: { execute: async () => { payments++; throw Error("unexpected_payment"); } } as never,
    });
    const response = await useCase.execute({ merchant_id: "mrc_1", session_id: "chk_1", conversation_id: "conv_1", user_message: request });
    assert.equal(response.message, verdict === "ALLOW" ? candidate : "Vamos finalizar seu pedido. Escolha uma das formas de pagamento disponíveis.");
    assert.equal(response.objection, expected);
    assert.equal(response.stage, "payment"); assert.ok(response.authorized_offer); assert.equal(response.authorized_offer.approved, false);
    const persisted = await sessions.getSession("mrc_1", "chk_1"); assert.ok(persisted);
    assert.deepEqual(persisted.cart, original.cart); assert.deepEqual(persisted.customer, original.customer);
    assert.equal(persisted.paymentMethod, undefined); assert.equal(persisted.chatHistory.at(-1)?.text, response.message);
    assert.equal(payments, 0); assert.equal(effects, 0); assert.equal(labelled.calls.length, 2);
  });
});
