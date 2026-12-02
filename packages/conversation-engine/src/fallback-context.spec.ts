import assert from "node:assert/strict";
import test from "node:test";
import { generateDeterministicReply, generateSalesReply, isDeterministicReply, type ConversationInput } from "./index.js";

const render = (input: Partial<ConversationInput>) => generateDeterministicReply({
  userMessage: "", brandVoice: "consultative", ...input,
});

const collectionQuestions = [
  "Por que precisa do meu nome?", "Posso usar nome de empresa?", "É seguro informar dados?",
  "Vão me mandar spam?", "Posso usar outro e-mail?", "Enviam a nota por e-mail?",
  "Reenviar código de e-mail", "Não recebi o código", "Qual e-mail foi usado?",
  "Por que o CPF é obrigatório?", "Posso informar CNPJ?", "É seguro enviar meu CPF?",
  "Vão me ligar?", "Rastreio por WhatsApp?", "Pode ser telefone fixo?",
  "Reenviar código SMS", "Não recebi o SMS", "Posso usar outro número?",
];
const shippingQuestions = [
  "Como calculo o frete?", "Entregam em todo o Brasil?", "Não sei meu CEP", "O CEP está correto?",
  "Não encontram meu endereço", "Qual o problema com o CEP?", "Não tem", "Como informo o bloco?",
  "Moro em zona rural", "Tem frete grátis?", "O prazo está muito longo", "Tem transportadora mais rápida?",
  "Qual o prazo médio?", "Tem opção de retirada?", "Como acompanho o pedido?",
];

for (const question of collectionQuestions) test(`FBC-01 collection prose has no action authority: ${question}`, () => {
  const reply = render({ stage: "data_collection", missingFields: ["email"], userMessage: question });
  assert.equal(reply.message, "Perfeito. Qual o seu melhor email para o pedido?");
  assert.equal(isDeterministicReply(reply), true);
});

for (const question of shippingQuestions) test(`FBC-01 shipping prose cannot establish policy: ${question}`, () => {
  assert.equal(render({ stage: "shipping", missingFields: ["CEP"], userMessage: question }).message,
    "Para calcular o frete, pode informar o CEP da entrega?");
});

test("FBC-01 negation and quoted old quick replies keep the native step", () => {
  for (const userMessage of ["Não é verdade que entregam em todo o Brasil", 'Ele disse "entregam em todo o Brasil".',
    "Não reenviar código de e-mail", "Não agradeci: meu pagamento falhou", "Obrigado", "Obrigada"]) {
    assert.equal(render({ stage: "payment", userMessage }).message,
      "Vamos finalizar seu pedido. Escolha uma das formas de pagamento disponíveis.");
  }
});

test("FBC-02 pending fields do not prove authentication or delivery", () => {
  const expected = new Map([
    ["nome", "Qual é seu nome completo para este pedido?"],
    ["código de verificação", "Informe o código de 6 dígitos, caso tenha recebido um por e-mail."],
    ["código de verificação do celular", "Informe o código de verificação do celular, caso tenha recebido um."],
    ["telefone", "Qual é seu celular com DDD para contato sobre o pedido?"],
  ]);
  for (const [field, message] of expected) {
    assert.equal(render({ stage: "data_collection", missingFields: [field], userMessage: "Reenviar código SMS" }).message, message);
  }
  assert.equal(render({ stage: "shipping", missingFields: ["confirmar endereço"] }).message,
    "Confira o endereço exibido no checkout. Está correto? (Sim/Não)");
  assert.equal(render({ stage: "shipping", missingFields: ["frete"], shippingOptions: [] }).message,
    "Consulte as opções de frete no checkout para continuar.");
});

test("FBC-02 terminal stages and absent context never infer completion from thanks", () => {
  assert.equal(render({ stage: "payment_pending", userMessage: "Obrigado" }).message,
    "Acompanhe a confirmação do pagamento no checkout.");
  assert.equal(render({ stage: "completed", userMessage: "Obrigado" }).message,
    "Confira o status e os detalhes do pedido no checkout.");
  assert.equal(render({ stage: "data_collection", missingFields: [] }).message,
    "Confira no checkout os dados pendentes para continuar.");
  assert.equal(render({ stage: "shipping", missingFields: [] }).message,
    "Confira no checkout o endereço e as opções de entrega para continuar.");
});

test("FBC-02 exact native field keys do not classify unknown labels by substrings", () => {
  for (const field of ["constructor", "__proto__", "outro número", "confirmar qualquer coisa", "sem complemento", "numero de telefone"]) {
    assert.equal(render({ stage: "shipping", missingFields: [field] }).message,
      "Confira no checkout o endereço e as opções de entrega para continuar.");
  }
});

test("FBC-03 native shipping steps and actual quote counts remain available", () => {
  for (const field of ["número", "numero"]) assert.equal(render({ stage: "shipping", missingFields: [field] }).message,
    "Qual é o número do imóvel para a entrega?");
  for (const field of ["complemento (ou responda que não tem)", "complemento (ou responda que nao tem)"])
    assert.equal(render({ stage: "shipping", missingFields: [field] }).message,
      'Tem complemento, como apto, bloco ou casa? Se não tiver, responda "Não tem".');
  assert.equal(render({ stage: "shipping", missingFields: ["confirmar endereço"],
    deliverySummary: "Referência para entrega: Avenida Paulista · Bela Vista · São Paulo/SP" }).message,
    "Localizei o endereço pelo CEP: Avenida Paulista · Bela Vista · São Paulo/SP. Está correto? (Sim/Não)");
  for (const count of [1, 2]) {
    const shippingOptions = Array.from({ length: count }, (_, i) => ({ carrier: "Fixture Carrier", method: `M${i}`, customerPrice: 19, deliveryDays: 3 }));
    assert.equal(render({ stage: "shipping", missingFields: ["frete"], shippingOptions, userMessage: "Não tem" }).message,
      `Calculei ${count} ${count === 1 ? "opção" : "opções"} de frete. Selecione ${count === 1 ? "ela" : "uma delas"} para seguirmos.`);
  }
});

test("FBC-03 approved backend offer remains a proposal with no mutation", () => {
  const authorizedOffer: ConversationInput["authorizedOffer"] = { id: "offer", merchantId: "m", sessionId: "s",
    approved: true, type: "discount_percent", value: 10, reason: "discount_allowed", marginAfterOffer: 0.5,
    expiresAt: "2999-01-01T00:00:00.000Z" };
  const before = structuredClone(authorizedOffer);
  const reply = render({ userMessage: "Não aplique nada", authorizedOffer });
  assert.equal(reply.message, "Consegui uma condição autorizada para este pedido: 10% de desconto. Quer que eu aplique agora?");
  assert.deepEqual(authorizedOffer, before);
});

test("FBC-03 unapproved offers remain neutral in deterministic and shared sales fallbacks", async () => {
  const expected = "Vou verificar a melhor condição permitida para este pedido. Se nenhuma oferta for liberada, te mostro a alternativa mais segura para continuar.";
  let attempts = 0;
  for (const type of ["discount_percent", "discount_fixed", "shipping_free", "shipping_discount_fixed", "none"] as const) {
    const offer: NonNullable<ConversationInput["authorizedOffer"]> = { id: "offer", merchantId: "m", sessionId: "s", type,
      value: type === "none" ? 0 : 10, approved: false, reason: "not_authorized", marginAfterOffer: 0.5, expiresAt: "2999-01-01T00:00:00.000Z" };
    const input: ConversationInput = { userMessage: "Quero desconto e frete grátis", brandVoice: "consultative", authorizedOffer: offer,
      fetchFn: async () => { attempts++; throw Error("unexpected_transport"); } };
    const before = structuredClone(offer);
    assert.equal(generateDeterministicReply(input).message, expected);
    assert.equal((await generateSalesReply(input)).message, expected);
    assert.deepEqual(offer, before);
  }
  assert.equal(attempts, 0);
});

test("FBC-03 each approved offer type remains a native proposal", () => {
  const cases = [
    { type: "discount_percent" as const, value: 10, label: "10% de desconto" },
    { type: "discount_fixed" as const, value: 12.5, label: "R$12.50 de desconto" },
    { type: "shipping_free" as const, value: 0, label: "frete grátis" },
    { type: "shipping_discount_fixed" as const, value: 12.5, label: "R$12.50 de redução no frete" },
  ];
  for (const { label, ...terms } of cases) assert.equal(render({ userMessage: "Como continuo?", authorizedOffer: {
    id: "offer", merchantId: "m", sessionId: "s", ...terms, approved: true, reason: "authorized", marginAfterOffer: 0.5,
    expiresAt: "2999-01-01T00:00:00.000Z",
  } }).message, `Consegui uma condição autorizada para este pedido: ${label}. Quer que eu aplique agora?`);
});

test("FBC-03 no-benefit type cannot substantiate a proposal even with an approved flag", async () => {
  const input: ConversationInput = { userMessage: "Como continuo?", brandVoice: "consultative", authorizedOffer: {
    id: "offer", merchantId: "m", sessionId: "s", type: "none", value: 0, approved: true, reason: "no_benefit",
    marginAfterOffer: 0.5, expiresAt: "2999-01-01T00:00:00.000Z",
  } };
  const expected = "Vou verificar a melhor condição permitida para este pedido. Se nenhuma oferta for liberada, te mostro a alternativa mais segura para continuar.";
  assert.equal(generateDeterministicReply(input).message, expected);
  assert.equal((await generateSalesReply(input)).message, expected);
});
