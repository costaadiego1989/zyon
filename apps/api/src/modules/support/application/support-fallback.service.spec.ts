import test from "node:test";
import assert from "node:assert/strict";
import { smartFallback } from "./support-fallback.service.js";

const DEFAULT_REPLY = "Não consegui confirmar as informações atuais da loja.";

test("smartFallback does not invent shipping status", () => {
  assert.equal(smartFallback("Qual o prazo de entrega?"), DEFAULT_REPLY);
  assert.equal(smartFallback("Como funciona o rastreamento?"), DEFAULT_REPLY);
  assert.equal(smartFallback("Posso alterar o frete?"), DEFAULT_REPLY);
});

test("smartFallback does not invent return policies", () => {
  assert.equal(smartFallback("Quero fazer uma troca de produto"), DEFAULT_REPLY);
  assert.equal(smartFallback("Posso cancelar o pedido?"), DEFAULT_REPLY);
  assert.equal(smartFallback("Como pedir reembolso?"), DEFAULT_REPLY);
});

test("smartFallback does not invent payment advice", () => {
  assert.equal(smartFallback("Meu cartão foi recusado"), DEFAULT_REPLY);
  assert.equal(smartFallback("Posso pagar com PIX?"), DEFAULT_REPLY);
  assert.equal(smartFallback("Pagar com boleto é seguro?"), DEFAULT_REPLY);
});

test("smartFallback does not invent stock status", () => {
  assert.equal(smartFallback("O produto está disponível?"), DEFAULT_REPLY);
  assert.equal(smartFallback("Quando esse item volta ao estoque?"), DEFAULT_REPLY);
});

test("smartFallback does not invent coupon rules", () => {
  assert.equal(smartFallback("Tenho um cupom de desconto"), DEFAULT_REPLY);
  assert.equal(smartFallback("Como funciona a promoção da loja?"), DEFAULT_REPLY);
});

test("smartFallback does not invent account recovery instructions", () => {
  assert.equal(smartFallback("Esqueci minha senha de acesso"), DEFAULT_REPLY);
  assert.equal(smartFallback("Não consigo fazer login"), DEFAULT_REPLY);
});

test("smartFallback uses a neutral reply for unrelated or empty input", () => {
  assert.equal(smartFallback("Como vocês estão hoje?"), DEFAULT_REPLY);
  assert.equal(smartFallback(""), DEFAULT_REPLY);
});

test("smartFallback does not infer facts from uppercase text", () => {
  assert.equal(smartFallback("PIX É SEGURO?"), DEFAULT_REPLY);
});
