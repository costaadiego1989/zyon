import test from "node:test";
import assert from "node:assert/strict";
import { CheckoutPaymentAdapter } from "./checkout-payment.adapter.js";
import { PaymentDispatchService } from "../application/services/payment-dispatch.service.js";
import { PaymentIntentEntity } from "../domain/payment-intent.entity.js";
import { InMemoryPaymentRepository } from "./in-memory-payment.repository.js";
import { InMemoryCheckoutRepository } from "../../checkout/infrastructure/repositories/in-memory-checkout.repository.js";
import { checkoutSession } from "../../checkout/__tests__/checkout-test-fixtures.js";
import { checkoutPaymentFailureSignal, checkoutSessionPrompt } from "../../checkout/domain/services/checkout-chat-context.js";

test("native failed transition persists typed checkout context across reload and copy changes", async () => {
  const sessions = new InMemoryCheckoutRepository();
  sessions.saveSession(checkoutSession());
  const payments = new InMemoryPaymentRepository();
  const checkout = new CheckoutPaymentAdapter(sessions, { appendOutbox: async () => {} } as never,
    { publish: async () => assert.fail("failure cannot publish an approval") } as never);
  const dispatch = new PaymentDispatchService(payments, checkout);
  const intent = PaymentIntentEntity.create({ merchantId: "mrc_1", sessionId: "chk_1", idempotencyKey: "native-failure",
    amountCents: 30000, currency: "BRL", method: "pix" });
  intent.markRequiresAction({ providerPaymentId: "controlled-payment" });
  await payments.saveIntent({ intent });
  await dispatch.markFailed(intent, "controlled_decline");
  assert.equal((await payments.getIntentById("mrc_1", intent.id))?.snapshot().status, "failed");
  const restored = JSON.parse(JSON.stringify(sessions.getSession("mrc_1", "chk_1")));
  assert.equal(restored.chatHistory.at(-1).checkoutPaymentOutcome, "failed");
  restored.chatHistory.at(-1).text = "O provedor informou um resultado; escolha como continuar.";
  assert.equal(checkoutSessionPrompt(restored).paymentJustFailed, true);
  sessions.saveSession(restored);
  assert.equal(checkoutPaymentFailureSignal(sessions.getSession("mrc_1", "chk_1")!), true);
  const count = restored.chatHistory.length;
  await dispatch.markFailed(intent, "duplicate");
  assert.equal(sessions.getSession("mrc_1", "chk_1")!.chatHistory.length, count);
  sessions.appendChatTurn("mrc_1", "chk_1", { role: "agent", text: "Vamos continuar.", occurredAt: new Date().toISOString() });
  assert.equal(checkoutSessionPrompt(sessions.getSession("mrc_1", "chk_1")!).paymentJustFailed, false);
});
