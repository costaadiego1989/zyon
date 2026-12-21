import test from "node:test";
import assert from "node:assert/strict";
import { conversionMessage } from "../../whatsapp-channel/application/services/whatsapp-conversion-message.js";
import type { ConversionView } from "@zyon/shared-types";

const view: ConversionView = {
  strategy: "balanced",
  shipping: { minimumCents: 10000, eligibleCents: 3100, gapCents: 6900, state: "pending" },
  cashback: { minimumCents: 5000, eligibleCents: 3100, gapCents: 1900, state: "pending", projectedCents: 0 },
  action: { kind: "coupon", code: "SOL", benefit: "5% de desconto", revision: "9",
    expiresAt: "2030-06-01T01:30:00Z", offerId: "a".repeat(64) },
};
test("T25-C15-faltantes aparecem no mesmo resumo", () => {
  const { text } = conversionMessage(view);
  assert.match(text, /69,00.*frete grátis/);
  assert.match(text, /19,00.*cashback/);
  assert.doesNotMatch(text, /aplicado/i);
});
test("T25-C36-prazo de Brasília cruza a data UTC", () => {
  assert.match(conversionMessage(view).text, /31\/05\/2030.*22:30.*Brasília/);
});
test("T25-C39-ação explícita do cupom e opção de recusa", () => {
  const { text, choices } = conversionMessage(view);
  assert.match(text, /SOL/);
  assert.match(text, /5% de desconto/);
  assert.deepEqual(choices, [{ label: "Aplicar cupom", decision: "accept" }, { label: "Agora não", decision: "decline" }]);
  assert.deepEqual(conversionMessage({ strategy: "balanced" }).choices, []);
});
