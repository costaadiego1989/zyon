import assert from "node:assert/strict";
import { test } from "node:test";
import { checkoutSession } from "../src/modules/checkout/__tests__/checkout-test-fixtures.js";
import { checkoutNavigationContext, checkoutNavigationBlock } from "../src/modules/checkout/domain/services/checkout-chat-navigation.js";
import { quickRepliesForStage } from "../src/modules/checkout/application/services/checkout-experience.service.js";

test("PQL-01 native checkout presents the three confirmed payment methods", () => {
  const context = checkoutNavigationContext(checkoutSession());
  assert.deepEqual(context.paymentMethods.map(({ key }) => key), ["pix", "credito", "debito"]);
  assert.deepEqual(checkoutNavigationBlock("show_payment_methods", context), {
    type: "payment_methods", data: { methods: context.paymentMethods },
  });
  assert.deepEqual(quickRepliesForStage("payment"), ["Cartão de crédito", "Cartão de débito", "PIX"]);
});

test("PQL-01 explicit backend capabilities still constrain legacy payment choices", () => {
  assert.deepEqual(quickRepliesForStage("payment", [], undefined, undefined,
    { pix: true, card: false, boleto: false }), ["PIX"]);
  assert.deepEqual(quickRepliesForStage("payment", [], undefined, undefined,
    { pix: false, card: false, boleto: true }), ["Boleto"]);
  assert.deepEqual(quickRepliesForStage("payment", [], undefined, undefined,
    { pix: false, card: false, boleto: false }), []);
});
