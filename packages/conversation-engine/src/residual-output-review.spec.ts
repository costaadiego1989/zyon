import test from "node:test";
import assert from "node:assert/strict";
import { prepareGeneratedTextReview, isReviewedGeneratedText, generateSalesReply, generateDeterministicReply, isDeterministicReply } from "./index.js";

const context = { schemaVersion: 1 as const, scope: "checkout" as const, kind: "reply" as const, merchantId: "merchant", sessionId: "session",
  contextVersion: "current", userRequest: "Sobre este produto", policy: { authority: "backend_only" }, facts: [] };
const candidate = "Chocolate 70% cacau. Não compartilhe senha ou CVV.";
const labelledAllow = async () => ({ allowed: true, reviewId: "human-labelled-test-double" });

test("residual receipt binds candidate and every context field; JSON cannot forge provenance", async () => {
  const input = { ...structuredClone(context), candidate };
  const binding = await prepareGeneratedTextReview(input, labelledAllow);
  assert.ok(binding); assert.equal(isReviewedGeneratedText(input, binding.receipt), true);
  assert.equal(isReviewedGeneratedText(input, JSON.parse(JSON.stringify(binding.receipt))), false);
  for (const patch of [{ candidate: "Other" }, { merchantId: "foreign" }, { sessionId: "other" }, { contextVersion: "stale" },
    { policy: { authority: "model" } }, { facts: [{ id: "new", source: "backend", merchantId: "merchant", sessionId: "session", entity: {}, value: 1 }] }]) {
    assert.equal(isReviewedGeneratedText({ ...input, ...patch }, binding.receipt), false);
  }
  assert.equal(isReviewedGeneratedText(input, undefined), false);
});

test("residual receipt never mints on rejection, uncertainty, mutation or unavailable review", async () => {
  const input = { ...structuredClone(context), candidate };
  assert.equal(await prepareGeneratedTextReview(input, async () => ({ allowed: false, reviewId: "rejected" })), undefined);
  assert.equal(await prepareGeneratedTextReview(input, undefined), undefined);
  assert.equal(await prepareGeneratedTextReview(input, async value => { value.candidate = "changed"; return labelledAllow(); }), undefined);
  assert.equal(await prepareGeneratedTextReview(input, async () => { throw new Error("unavailable"); }), undefined);
});

test("residual receipt native provenance cannot approve caller or altered templates", () => {
  const native = generateDeterministicReply({ userMessage: "oi", brandVoice: "consultative" });
  assert.equal(isDeterministicReply(native), true);
  assert.equal(isDeterministicReply(structuredClone(native)), false);
  native.message = "Injected"; assert.equal(isDeterministicReply(native), false);
});

test("residual legacy generation shares a bounded deadline and suppresses context changes", async () => {
  for (const mode of ["generation", "review", "mutation"] as const) {
    let calls = 0, reviews = 0;
    const reviewContext = structuredClone(context);
    const result = await generateSalesReply({ userMessage: "oi", brandVoice: "consultative", provider: "openai_chat", apiKey: "synthetic",
      review: { context: reviewContext, timeoutMs: 50, complete: async () => {
        reviews++; await new Promise(resolve => setTimeout(resolve, 100)); return labelledAllow(); } },
      fetchFn: async () => {
        calls++; if (mode === "generation") await new Promise(resolve => setTimeout(resolve, 100));
        if (mode === "mutation") reviewContext.contextVersion = "changed";
        return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ schemaVersion: 1, message: candidate }) } }],
          usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 } });
      } });
    assert.equal(result.message, generateDeterministicReply({ userMessage: "oi", brandVoice: "consultative" }).message);
    assert.equal(calls, 1); assert.equal(reviews, mode === "review" ? 1 : 0);
  }
});

for (const provider of ["openai_chat", "openai_responses"] as const) for (const allow of [true, false]) {
  test(`residual legacy generation structured ${provider} review ${allow}`, async () => {
    let calls = 0, reviews = 0; const reviewed: string[] = [];
    const result = await generateSalesReply({ userMessage: "Sobre este produto", brandVoice: "consultative", provider, apiKey: "synthetic",
      review: { context, complete: async input => { reviews++; reviewed.push(input.candidate); return { allowed: allow, reviewId: "labelled" }; } },
      fetchFn: async (_url, init) => { calls++; const body = JSON.parse(String(init?.body));
        assert.ok(provider === "openai_chat" ? body.response_format : body.text.format);
        const text = JSON.stringify({ schemaVersion: 1, message: candidate });
        return Response.json(provider === "openai_chat" ? { choices: [{ finish_reason: "stop", message: { content: text } }],
          usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 } } : { status: "completed",
          output: [{ type: "message", status: "completed", content: [{ type: "output_text", text }] }],
          usage: { input_tokens: 10, output_tokens: 10, total_tokens: 20 } });
      } });
    assert.equal(calls, 1); assert.equal(reviews, 1); assert.deepEqual(reviewed, [candidate]);
    assert.equal(result.message, allow ? candidate : generateDeterministicReply({ userMessage: context.userRequest, brandVoice: "consultative" }).message);
  });
}

test("residual legacy generation rejects missing review and malformed provider protocol", async () => {
  let calls = 0, reviews = 0;
  const base = { userMessage: "oi", brandVoice: "consultative" as const, provider: "openai_chat" as const, apiKey: "synthetic",
    fetchFn: async () => { calls++; return Response.json({}); } };
  await generateSalesReply(base); assert.equal(calls, 0);
  for (const patch of [{ content: candidate }, { content: JSON.stringify({ schemaVersion: 1, message: candidate }), finish: "length" },
    { content: JSON.stringify({ schemaVersion: 2, message: candidate }), finish: "stop" },
    { content: JSON.stringify({ schemaVersion: 1, message: candidate, reviewed: true }), finish: "stop" },
    { content: JSON.stringify({ schemaVersion: 1, message: candidate }), finish: "stop", refusal: "refused" },
    { content: JSON.stringify({ schemaVersion: 1, message: candidate }), finish: "stop", tools: [{ id: "call" }] }]) {
    const result = await generateSalesReply({ ...base, review: { context, complete: async () => { reviews++; return labelledAllow(); } },
      fetchFn: async () => Response.json({ choices: [{ finish_reason: patch.finish, message: { content: patch.content, refusal: patch.refusal, tool_calls: patch.tools } }],
        usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 } }) });
    assert.equal(result.message, generateDeterministicReply(base).message);
  }
  assert.equal(reviews, 0);
});

test("residual legacy generation bounds input and treats usage overrun as no candidate", async () => {
  let calls = 0, reviews = 0;
  const review = { context: structuredClone(context), complete: async () => { reviews++; return labelledAllow(); } };
  const base = { userMessage: "oi", brandVoice: "consultative" as const, provider: "openai_chat" as const, apiKey: "synthetic", review };
  await generateSalesReply({ ...base, review: { ...review, context: { ...context, policy: { huge: "x".repeat(64_000) } } },
    fetchFn: async () => { calls++; return Response.json({}); } });
  assert.equal(calls, 0);
  const result = await generateSalesReply({ ...base, fetchFn: async () => { calls++;
    return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ schemaVersion: 1, message: candidate }) } }],
      usage: { prompt_tokens: 10, completion_tokens: 701, total_tokens: 711 } }); } });
  assert.equal(calls, 1); assert.equal(reviews, 0);
  assert.equal(result.message, generateDeterministicReply(base).message);
});
