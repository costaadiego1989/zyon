import test from "node:test";
import assert from "node:assert/strict";
import { CancelPaymentIntentUseCase } from "../application/cancel-payment-intent.use-case.js";
import { EvmCryptoPaymentAdapter } from "../infrastructure/evm-crypto-payment.adapter.js";
test("PAY-03 USDC requires manual refund and does not claim cancellation", async () => {
  const provider = new EvmCryptoPaymentAdapter({} as never, {} as never);
  const merchantId = "store",
    sessionId = "checkout",
    intentId = "intent",
    globalUserId = "buyer";
  assert.equal(
    (
      await provider.refundPayment({
        merchantId,
        providerPaymentId: "crypto_intent",
        amountCents: 500,
      })
    ).status,
    "manual_required"
  );
  const intent = {
    snapshot: () => ({
      id: intentId,
      merchantId,
      sessionId,
      method: "crypto",
      status: "requires_action",
      providerPaymentId: "crypto_intent",
    }),
  };
  const useCase = new CancelPaymentIntentUseCase(
    { getIntentById: async () => intent } as never,
    {
      getSession: async () => ({
        merchantId,
        sessionId,
        globalUserId,
        cart: { items: [] },
      }),
    } as never,
    provider as never
  );
  for (let i = 0; i < 2; i++) {
    const reply = await useCase.execute({
      merchantId,
      sessionId,
      intentId,
      buyer: { globalUserId },
      idempotencyKey: "local",
    } as never);
    assert.equal(reply.cancellation, "unsupported");
    assert.equal(reply.status, "requires_action");
  }
});
