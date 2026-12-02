import test from "node:test";
import assert from "node:assert/strict";
import { generateDeterministicReply, generateSalesReply, isSafeGeneratedMessage, prepareGeneratedTextReview, type Objection } from "./index.js";

const reviewed = (allowed = true, merchantId = "m", sessionId = "s", buyerObjection: Objection = "unknown") => ({ context: { schemaVersion: 1 as const, scope: "checkout" as const, kind: "reply" as const,
  merchantId, sessionId, contextVersion: "labelled", userRequest: "", policy: {}, facts: [] },
  complete: async () => ({ allowed, reviewId: "human-labelled-test-double", buyerObjection }) });
const wireMessage = (message: string) => ({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ schemaVersion: 1, message }) } }],
  usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 } });

// ─── generateDeterministicReply (no LLM) ─────────────────────────────────────

test("generateDeterministicReply returns template without any network call", () => {
  const originalFetch = globalThis.fetch;
  let called = false;
  globalThis.fetch = (async () => { called = true; return new Response("", { status: 200 }); }) as typeof fetch;
  try {
    const result = generateDeterministicReply({ userMessage: "esta caro", brandVoice: "consultative" });
    assert.equal(called, false, "must not call fetch");
    assert.equal(result.objection, "unknown", "offline prose has no semantic assessment");
    assert.ok(result.message.length > 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("generateDeterministicReply returns synchronously (no Promise returned)", () => {
  const result = generateDeterministicReply({ userMessage: "frete caro", brandVoice: "consultative" });
  assert.ok(!(result instanceof Promise), "must be synchronous");
  assert.equal(result.objection, "unknown", "offline prose has no semantic assessment");
});

test("generateDeterministicReply uses stage templates for data_collection", () => {
  const result = generateDeterministicReply({
    userMessage: "ok",
    brandVoice: "consultative",
    stage: "data_collection",
    missingFields: ["email"]
  });
  assert.ok(result.message.length > 0);
  assert.equal(result.objection, "unknown");
});

test("generateDeterministicReply uses stage templates for shipping", () => {
  const result = generateDeterministicReply({
    userMessage: "ok",
    brandVoice: "consultative",
    stage: "shipping",
    missingFields: ["CEP"]
  });
  assert.match(result.message, /CEP/i);
});

test("generateDeterministicReply asks for complement after number without repeating number", () => {
  const result = generateDeterministicReply({
    userMessage: "95",
    brandVoice: "consultative",
    stage: "shipping",
    missingFields: ["complemento (ou responda que nao tem)"]
  });

  assert.match(result.message, /complemento/i);
  assert.match(result.message, /N[aã]o tem/i);
  assert.doesNotMatch(result.message, /numero e complemento/i);
});

test("generateDeterministicReply asks to select freight when quotes are ready", () => {
  const result = generateDeterministicReply({
    userMessage: "Nao tem",
    brandVoice: "consultative",
    stage: "shipping",
    missingFields: ["frete"],
    shippingOptions: [
      { carrier: "Correios", method: "PAC", customerPrice: 19.9, deliveryDays: 7 },
      { carrier: "Correios", method: "Sedex", customerPrice: 29.9, deliveryDays: 3 }
    ]
  });

  assert.match(result.message, /frete/i);
  assert.match(result.message, /Selecione|escol/i);
  assert.doesNotMatch(result.message, /CEP/i);
});

test("generateDeterministicReply shows address confirmation (not CEP error) when address found", () => {
  const result = generateDeterministicReply({
    userMessage: "01310100",
    brandVoice: "consultative",
    stage: "shipping",
    missingFields: ["confirmar endereço"],
    deliverySummary: "Referência para entrega: Avenida Paulista · Bela Vista · São Paulo/SP"
  });
  assert.doesNotMatch(result.message, /não consegui|Não consegui/i);
  assert.match(result.message, /Localizei|localizei/i);
  assert.match(result.message, /Avenida Paulista/);
  assert.match(result.message, /Sim\/Não/i);
});

test("generateDeterministicReply shows CEP error when missingFields is confirmar CEP", () => {
  const result = generateDeterministicReply({
    userMessage: "99999999",
    brandVoice: "consultative",
    stage: "shipping",
    missingFields: ["confirmar CEP"]
  });
  assert.match(result.message, /não consegui localizar|Não consegui localizar/i);
});

test("generateDeterministicReply mentions approved offer in reply", () => {
  const result = generateDeterministicReply({
    userMessage: "quero desconto",
    brandVoice: "consultative",
    authorizedOffer: {
      id: "off_1",
      merchantId: "mrc_1",
      sessionId: "chk_1",
      type: "discount_percent",
      value: 10,
      approved: true,
      reason: "discount_allowed",
      marginAfterOffer: 0.5,
      expiresAt: "2999-01-01T00:00:00.000Z"
    }
  });
  assert.match(result.message, /10%/);
});

test("generateSalesReply sends OpenAI-compatible chat completion payloads", async () => {
  const originalFetch = globalThis.fetch;
  const calls: Array<{ url: string; body: unknown; headers: HeadersInit | undefined }> = [];
  globalThis.fetch = (async (url, init) => {
    calls.push({
      url: String(url),
      body: JSON.parse(String(init?.body)),
      headers: init?.headers
    });
    return new Response(
      JSON.stringify(wireMessage("Posso aplicar a condicao autorizada agora.")),
      { status: 200 }
    );
  }) as typeof fetch;

  try {
    const reply = await generateSalesReply({
      review: reviewed(true, "m", "s", "price"),
      provider: "openai_chat",
      apiKey: "deepseek-key",
      baseUrl: "https://deepseek.test/v1",
      model: "deepseek-chat",
      userMessage: "esta caro",
      brandVoice: "consultative",
      failOnProviderError: true
    });

    assert.equal(reply.objection, "price");
    assert.equal(reply.message, "Posso aplicar a condicao autorizada agora.");
    assert.equal(calls[0]?.url, "https://deepseek.test/v1/chat/completions");
    assert.equal((calls[0]?.body as { model?: string }).model, "deepseek-chat");
    assert.equal(
      ((calls[0]?.body as { messages?: Array<{ role: string; content: string }> }).messages ?? [])[0]?.role,
      "system"
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("generateSalesReply falls back when provider is unavailable unless strict mode is enabled", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response("rate limited", { status: 429 })) as typeof fetch;

  try {
    const fallback = await generateSalesReply({
      review: reviewed(),
      provider: "openai_chat",
      apiKey: "deepseek-key",
      userMessage: "frete caro",
      brandVoice: "consultative"
    });

    assert.equal(fallback.objection, "unknown", "provider failure has no admitted assessment");
    const ascii = fallback.message
      .normalize("NFD")
      .replace(/\p{Diacritic}/gu, "");
    assert.match(ascii, /melhor condicao permitida|condicao autorizada/);
    await assert.rejects(
      () =>
        generateSalesReply({
          review: reviewed(),
          provider: "openai_chat",
          apiKey: "deepseek-key",
          userMessage: "frete caro",
          brandVoice: "consultative",
          failOnProviderError: true
        }),
      /ai_provider_http_429/
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("generateSalesReply rejects unsafe provider text that exceeds authorized commercial terms", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify(wireMessage("Consegui liberar 90% de desconto para fechar agora.")),
      { status: 200 }
    )) as typeof fetch;

  try {
    const reply = await generateSalesReply({
      review: reviewed(false, "mrc_1", "chk_1"),
      provider: "openai_chat",
      apiKey: "deepseek-key",
      userMessage: "quero 90% de desconto",
      brandVoice: "consultative",
      authorizedOffer: {
        id: "off_1",
        merchantId: "mrc_1",
        sessionId: "chk_1",
        type: "discount_percent",
        value: 10,
        approved: true,
        reason: "discount_allowed",
        marginAfterOffer: 0.5,
        expiresAt: "2999-01-01T00:00:00.000Z"
      }
    });

    assert.notEqual(reply.message, "Consegui liberar 90% de desconto para fechar agora.");
    assert.equal(reply.message, "Consegui uma condição autorizada para este pedido: 10% de desconto. Quer que eu aplique agora?");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("generateSalesReply forwards cart, merchant and history to the chat completion", async () => {
  const originalFetch = globalThis.fetch;
  const calls: Array<{ url: string; body: any }> = [];
  globalThis.fetch = (async (url, init) => {
    calls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
    return new Response(
      JSON.stringify(wireMessage("Posso aplicar 5% agora?")),
      { status: 200 }
    );
  }) as typeof fetch;

  try {
    const reply = await generateSalesReply({
      review: reviewed(),
      userMessage: "esta caro",
      brandVoice: "consultative",
      provider: "openai_chat",
      apiKey: "sk-test",
      merchantName: "Loja Demo",
      cart: {
        currency: "BRL",
        total: 200,
        items: [{ sku: "x", name: "Bolsa", price: 200, cost: 100, quantity: 1 }]
      },
      authorizedOffer: {
        id: "off_demo",
        merchantId: "m",
        sessionId: "s",
        type: "discount_percent",
        value: 10,
        approved: true,
        reason: "discount_allowed",
        marginAfterOffer: 0.5,
        expiresAt: "2999-01-01T00:00:00.000Z"
      },
      history: [
        { role: "buyer", text: "oi", occurredAt: "2026-05-04T12:00:00Z" },
        { role: "agent", text: "Olá! Posso ajudar.", occurredAt: "2026-05-04T12:00:01Z" }
      ],
      failOnProviderError: true
    });

    assert.equal(reply.message, "Posso aplicar 5% agora?");
    const sent = calls[0]?.body as { messages: Array<{ role: string; content: string }> };
    assert.ok(
      sent.messages.some((m) => m.role === "system" && m.content.includes("Loja Demo")),
      "system mentions merchant"
    );
    assert.ok(
      sent.messages.some((m) => m.role === "system" && m.content.includes("Bolsa")),
      "system mentions cart item name"
    );
    assert.equal(
      sent.messages.find((m) => m.role === "user" && m.content === "esta caro")?.role,
      "user"
    );
    assert.equal(
      sent.messages.filter((m) => m.role === "user" || m.role === "assistant").length,
      3,
      "history (2) + current user (1) forwarded"
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("isSafeGeneratedMessage requires contextual provenance for delivery, stock, payment and normal replies", async () => {
  assert.equal(isSafeGeneratedMessage("Entrega garantida amanha para voce."), false);
  assert.equal(isSafeGeneratedMessage("Produto reservado e estoque garantido."), false);
  assert.equal(isSafeGeneratedMessage("Seu pagamento foi aprovado."), false);
  assert.equal(isSafeGeneratedMessage("Liberei frete gratis para fechar."), false);
  const candidate = "Posso te ajudar a finalizar com seguranca.";
  assert.equal(isSafeGeneratedMessage(candidate), false);
  const review = await prepareGeneratedTextReview({ ...reviewed().context, candidate, policy: { authorizedOffer: null } }, reviewed().complete);
  assert.equal(isSafeGeneratedMessage(candidate, undefined, review), true);
});
