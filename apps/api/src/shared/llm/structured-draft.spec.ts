import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";
import { configuredDraftCompletion, generateReviewedDraft } from "./structured-draft.js";

test("expanded product-seo shared draft validates bounded context before any model call", async () => {
  let calls = 0;
  const complete = async () => { calls++; return null; };
  for (const facts of [[{ id: "fact", source: "catalog", entity: {}, value: "x".repeat(33_000) }],
    [{ id: "same", source: "catalog", entity: {}, value: null }, { id: "same", source: "catalog", entity: {}, value: null }]]) {
    assert.equal(await generateReviewedDraft({ merchantId: "m", source: "product_seo", prompt: "JSON draft", userRequest: "draft", schema: z.strictObject({ draft: z.string() }), facts, complete }), undefined);
  }
  assert.equal(calls, 0);
});

test("expanded product-seo shared draft deadline bounds a non-cooperative completion without retry", async () => {
  let calls = 0;
  // Keep the event loop alive while exercising the actual shared abort race.
  const keepAlive = setTimeout(() => {}, 1000);
  try {
    const result = await generateReviewedDraft({ merchantId: "m", source: "product_seo", prompt: "JSON draft", userRequest: "draft",
      schema: z.strictObject({ draft: z.string() }), facts: [], timeoutMs: 10,
      complete: async () => { calls++; return new Promise(() => {}); } });
    assert.equal(result, undefined); assert.equal(calls, 1);
  } finally { clearTimeout(keepAlive); }
});

test("expanded product-seo configured transport preserves funded provider JSON mode and cancellation", async t => {
  const keys = ["DEEPSEEK_API_KEY", "DEEPSEEK_BASE_URL", "DEEPSEEK_MODEL", "OPENAI_API_KEY", "OPENROUTER_API_KEY", "LOCAL_LLM_BASE_URL"];
  const original = keys.map(key => [key, process.env[key]] as const);
  t.after(() => { for (const [key, value] of original) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } });
  process.env.DEEPSEEK_API_KEY = "synthetic-text"; process.env.OPENAI_API_KEY = "synthetic-voice";
  process.env.DEEPSEEK_BASE_URL = "https://api.deepseek.com/v1"; process.env.DEEPSEEK_MODEL = "deepseek-flash";
  const requests: any[] = [];
  t.mock.method(globalThis, "fetch", async (url: unknown, init: any) => {
    requests.push({ url, init, body: JSON.parse(init.body) });
    return Response.json({ choices: [{ finish_reason: "stop", message: { content: '{"draft":"ok"}' } }],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } });
  });
  const complete = configuredDraftCompletion("product_seo"); assert.ok(complete);
  const signal = AbortSignal.timeout(1000);
  const result = await complete({ messages: [{ role: "system", content: "Return JSON" }], responseFormat: { type: "json_object" }, signal, maxTokens: 800, temperature: 0 });
  assert.equal(requests.length, 1); assert.equal(requests[0].url, "https://api.deepseek.com/v1/chat/completions");
  assert.equal(requests[0].body.model, "deepseek-flash"); assert.deepEqual(requests[0].body.response_format, { type: "json_object" });
  assert.deepEqual(requests[0].body.thinking, { type: "disabled" }); assert.equal(requests[0].init.signal, signal);
  assert.equal(result?.usageKnown, true); assert.equal(result?.finishReason, "stop");
});
