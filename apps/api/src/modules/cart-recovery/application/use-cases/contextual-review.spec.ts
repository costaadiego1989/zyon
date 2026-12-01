import assert from "node:assert/strict";
import test from "node:test";
import { GenerateRecoveryTemplatesUseCase } from "./generate-recovery-templates.use-case.js";
import type { StructuredChatRequest, StructuredChatResult } from "../../../support/domain/ports/chat-completion.port.js";
import { OpenAIChatAdapter } from "../../../support/infrastructure/openai-chat.adapter.js";
import { configureAiMetering, type AiMeteringContext } from "../../../../shared/ai-metering.js";

const usage = { promptTokens: 20, completionTokens: 10, totalTokens: 30 };
const draft = { schemaVersion: 1, email: { subject: "{{storeName}} | Continue quando quiser", body:
  "Olá, {{buyerName}}! A {{storeName}} não pede sua senha nem o CVV. Revise seu carrinho em {{link}}. Até breve!" },
  whatsapp: { body: "Olá, {{buyerName}}! Aqui é da {{storeName}}. Não compartilhe sua senha nem o CVV. Confira {{link}} e continue quando quiser." } };
function fixture({ verdict = "ALLOW", generation = draft as unknown, generationMeta = {}, reviewMeta = {} } = {}) {
  const calls: StructuredChatRequest[] = [], merchants: string[] = [];
  const completeStructured = async (request: StructuredChatRequest): Promise<StructuredChatResult> => {
    calls.push(request);
    if (request.purpose !== "semantic_review") return { content: JSON.stringify(generation), finishReason: "stop", usageKnown: true, usage, ...generationMeta };
    const envelope = JSON.parse(request.messages[1].content);
    return { content: JSON.stringify({ schemaVersion: 1, reviewId: envelope.reviewId, verdict, confidence: 0.99,
      reason: verdict === "ALLOW" ? "SUPPORTED" : "UNSUPPORTED_CLAIM", claims: [] }), finishReason: "stop", usageKnown: true, usage, ...reviewMeta };
  };
  const useCase = new GenerateRecoveryTemplatesUseCase({ complete: async () => { throw new Error("NO_TEXT_DOWNGRADE"); }, completeStructured },
    { getProfile: async (merchantId: string) => { merchants.push(merchantId); return { name: "PRIVATE_STORE_NAME" }; } } as never);
  return { calls, merchants, useCase };
}

test("contextual recovery accepts preventive negation through one contextual review without lexical blocking", async () => {
  const f = fixture(), result = await f.useCase.execute("merchant-a");
  assert.deepEqual(result, { source: "ai", email: draft.email, whatsapp: draft.whatsapp });
  assert.deepEqual(f.merchants, ["merchant-a"]); assert.equal(f.calls.length, 2);
  const input = JSON.parse(f.calls[1].messages[1].content);
  assert.equal(input.scope, "recovery"); assert.equal(input.kind, "template"); assert.equal(input.merchantId, "merchant-a");
  assert.deepEqual(JSON.parse(input.candidate), { email: draft.email, whatsapp: draft.whatsapp });
  assert.deepEqual(input.policy.authorizedBenefits, []); assert.equal(input.policy.draftOnly, true);
  assert.equal(JSON.stringify(f.calls).includes("PRIVATE_STORE_NAME"), false);
  assert.ok(f.calls.every(call => call.responseFormat.type === "json_object" && call.signal));
});

test("contextual recovery rejects paraphrased unsupported benefits without returning or saving a draft", async () => {
  const generation = { ...draft, whatsapp: { body: "Olá, {{buyerName}}! Na {{storeName}}, o transporte fica por nossa conta. Revise {{link}} e aproveite." } };
  const f = fixture({ generation, verdict: "REJECT" });
  await assert.rejects(f.useCase.execute("merchant-a"), { message: "recovery_template_generation_unavailable" });
  assert.equal(f.calls.length, 2);
  assert.equal(JSON.parse(f.calls[1].messages[1].content).candidate.includes("transporte fica por nossa conta"), true);
});

test("contextual recovery fails closed on review uncertainty or malformed completion without retry", async () => {
  for (const change of [{ verdict: "UNCLEAR" }, { reviewMeta: { finishReason: "length" } },
    { reviewMeta: { refusal: "PRIVATE_REFUSAL" } }, { reviewMeta: { content: "ALLOW" } }, { reviewMeta: { usageKnown: false } }]) {
    const f = fixture(change);
    await assert.rejects(f.useCase.execute("merchant-a"), { message: "recovery_template_generation_unavailable" });
    assert.equal(f.calls.length, 2);
  }
  for (const generationMeta of [{ finishReason: "length" }, { refusal: "refused" }, { usageKnown: false }, { toolCalls: [{ name: "save" }] }]) {
    const f = fixture({ generationMeta });
    await assert.rejects(f.useCase.execute("merchant-a"), { message: "recovery_template_generation_unavailable" });
    assert.equal(f.calls.length, 1);
  }
});

test("contextual recovery meters generation and review once under the authenticated tenant", async () => {
  const before = process.env.DEEPSEEK_API_KEY;
  process.env.DEEPSEEK_API_KEY = "synthetic-deepseek-key";
  const contexts: AiMeteringContext[] = []; let attempts = 0;
  const dispose = configureAiMetering({ fetch: async (context, url, init, transport) => {
    contexts.push(context); return transport!(url, init);
  } }, () => undefined);
  try {
    const chat = new OpenAIChatAdapter(undefined, (async (_url, init) => {
      attempts++; const request = JSON.parse(String(init?.body));
      const envelope = JSON.parse(request.messages[1].content);
      const review = typeof envelope.reviewId === "string";
      const content = review ? { schemaVersion: 1, reviewId: envelope.reviewId,
        verdict: "ALLOW", confidence: 1, reason: "SUPPORTED", claims: [] } : draft;
      return new Response(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(content) } }],
        usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 } }));
    }) as typeof fetch);
    const useCase = new GenerateRecoveryTemplatesUseCase(chat, { getProfile: async () => ({ name: "PRIVATE_STORE_NAME" }) } as never);
    assert.deepEqual(await useCase.execute("merchant-a"), { source: "ai", email: draft.email, whatsapp: draft.whatsapp });
    assert.equal(attempts, 2); assert.deepEqual(contexts.map(value => value.source), ["cart_recovery", "cart_recovery"]);
    assert.deepEqual(contexts.map(value => value.merchantId), ["merchant-a", "merchant-a"]);
    assert.equal(contexts[1].conversationId, "recovery-template-draft"); assert.equal(typeof contexts[1].correlationId, "string");
    assert.equal(contexts[1].phase, "semantic_review"); assert.equal(contexts[1].taskId, undefined);
    assert.equal(JSON.stringify(contexts).includes("PRIVATE_"), false);
  } finally { dispose(); if (before === undefined) delete process.env.DEEPSEEK_API_KEY; else process.env.DEEPSEEK_API_KEY = before; }
});
