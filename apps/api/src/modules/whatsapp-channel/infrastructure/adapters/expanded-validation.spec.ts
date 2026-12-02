import assert from "node:assert/strict";
import { test } from "node:test";
import { CheckoutWhatsAppConversationAdapter } from "./checkout-whatsapp-conversation.adapter.js";
import { SendChatMessageUseCase } from "../../../checkout/application/use-cases/send-chat-message.use-case.js";
import { checkoutSession, merchantRules } from "../../../checkout/__tests__/checkout-test-fixtures.js";

function fixture() {
  const session = checkoutSession({ customer: { email: "buyer@example.invalid", otp_code: "123456", email_verified: false } });
  const adapter = new CheckoutWhatsAppConversationAdapter({} as never, { getSession: async () => session } as never);
  const state = { conversationId: "conversation", checkoutSessionId: session.sessionId, history: [] };
  return { session, adapter, state, render: (response: unknown) => (adapter as any).checkoutUi(response, state, "Loja", "999999", session.merchantId) };
}

test("expanded otp backend validation outcome survives WhatsApp rendering without a phrase dictionary", async () => {
  const f = fixture(), appended: any[] = [];
  const backend = { sessions: { appendChatExchange: async (input: any) => {
    appended.push(input); return { ...f.session, chatHistory: [input.buyer, input.agent] };
  } }, experienceConfig: { platformFeeBrl: 0 } };
  const error = "Esse código não confere. Tente novamente.";
  const response = await (SendChatMessageUseCase.prototype as any).buildOtpValidationResponse.call(backend,
    { merchant_id: f.session.merchantId, session_id: f.session.sessionId, user_message: "999999" }, error,
    { session: f.session, rules: merchantRules(), merchant: { id: f.session.merchantId, name: "Loja" } });
  assert.deepEqual(response.input_validation, { status: "invalid" }); assert.equal(appended.length, 1);
  assert.equal(appended[0].merchantId, f.session.merchantId); assert.equal(appended[0].sessionId, f.session.sessionId);
  const result = await f.render(response);
  assert.equal(result.agentMessage, error); assert.equal(f.session.customer?.email_verified, false);
  assert.equal(JSON.stringify(result).includes("123456"), false);
});

test("expanded otp legacy response errors remain intact even without new metadata", async () => {
  for (const message of ["Esse código não confere. Tente novamente.", "Confira os dígitos informados e envie novamente."]) {
    const f = fixture(), result = await f.render({ session_id: f.session.sessionId, message, missing_fields: ["código de verificação"] });
    assert.equal(result.agentMessage, message); assert.equal(f.session.customer?.email_verified, false);
  }
});

test("expanded otp a persisted challenge alone does not manufacture a delivery confirmation", async () => {
  const f = fixture(), prompt = "Informe o código de verificação da sua conta.";
  const result = await f.render({ session_id: f.session.sessionId, message: prompt, missing_fields: ["código de verificação"] });
  assert.equal(result.agentMessage, prompt); assert.equal(f.session.customer?.email_verified, false);
  assert.equal(JSON.stringify(result).includes("123456"), false);
});

test("expanded otp typed validation failure takes precedence over a generic collection prompt", async () => {
  const f = fixture(), error = "Confira o dado informado antes de continuar.";
  const result = await f.render({ session_id: f.session.sessionId, message: error,
    input_validation: { status: "invalid" }, missing_fields: ["nome"] });
  assert.equal(result.agentMessage, error); assert.equal(f.session.customer?.email_verified, false);
});
