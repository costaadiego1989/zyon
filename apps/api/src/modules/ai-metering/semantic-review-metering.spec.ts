import assert from "node:assert/strict";
import test from "node:test";
import { OpenAIChatAdapter } from "../support/infrastructure/openai-chat.adapter.js";
import { AiMeteringService } from "./ai-metering.service.js";
import { reviewGeneratedText } from "../../shared/llm/semantic-review.js";
import { configureAiMetering, meteredAiFetch, withAiMetering, type AiMeteringContext } from "../../shared/ai-metering.js";

test("review metering preserves existing policy source, automation task and separate correlation", async () => {
  const previous = process.env.DEEPSEEK_API_KEY; process.env.DEEPSEEK_API_KEY = "synthetic-deepseek-key";
  const seen: AiMeteringContext[] = [];
  const dispose = configureAiMetering({ fetch: async (context, input, init, transport) => {
    seen.push({ ...context }); return transport!(input, init);
  } }, () => undefined);
  try {
    const adapter = new OpenAIChatAdapter(undefined, (async (_url, init) => {
      const request = JSON.parse(String(init?.body)), envelope = JSON.parse(request.messages[1].content);
      return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ schemaVersion: 1,
        reviewId: envelope.reviewId, verdict: "ALLOW", confidence: 1, reason: "SUPPORTED", claims: [] }) } }],
        usage: { prompt_tokens: 2, completion_tokens: 1, total_tokens: 3 } });
    }) as typeof fetch);
    const result = await withAiMetering({ merchantId: "merchant", source: "buyer_support", taskId: "existing-task", costCenter: "automation" }, async () => {
      const review = await reviewGeneratedText(adapter.completeStructured.bind(adapter), { schemaVersion: 1, scope: "support", kind: "reply",
        merchantId: "merchant", sessionId: "conversation", contextVersion: "v1", candidate: "Posso ajudar?", userRequest: "Oi", policy: {}, facts: [] });
      await meteredAiFetch("buyer_support", (async () => Response.json({})) as typeof fetch)("https://api.deepseek.com/v1/chat/completions");
      return review;
    });
    assert.equal(result.allowed, true); assert.equal(seen.length, 2);
    assert.equal(seen[0].source, "buyer_support"); assert.equal(seen[0].taskId, "existing-task"); assert.equal(seen[0].costCenter, "automation");
    assert.equal(seen[0].correlationId, result.reviewId); assert.equal(seen[0].phase, "semantic_review");
    assert.equal(seen[1].source, "buyer_support"); assert.equal(seen[1].taskId, "existing-task");
    assert.equal(seen[1].correlationId, undefined); assert.equal(seen[1].phase, undefined);
  } finally { dispose(); if (previous === undefined) delete process.env.DEEPSEEK_API_KEY; else process.env.DEEPSEEK_API_KEY = previous; }
});

test("review metering persists provider, model, phase and correlation without changing price component", async () => {
  let stored: Record<string, unknown> | undefined;
  const db = { merchant: { findUnique: async () => ({ id: "merchant", billingAccountMerchantId: null }) },
    aiUsageEvent: { upsert: async ({ create }: { create: Record<string, unknown> }) => { stored = create; return { id: "usage", ...create }; } } };
  const meter = new AiMeteringService(db as never, {} as never, null, { authorize: async (context: AiMeteringContext) => {
    assert.equal(context.source, "buyer_support"); return { actorId: "owner", actorRole: "owner" };
  } } as never);
  await meter.begin({ merchantId: "merchant", source: "buyer_support", taskId: "existing-task", correlationId: "review-id",
    phase: "semantic_review" }, "deepseek", "deepseek-chat", "credential-scope");
  assert.equal(stored?.taskId, "existing-task"); assert.equal(stored?.correlationId, "review-id");
  assert.equal(stored?.provider, "deepseek"); assert.equal(stored?.model, "deepseek-chat");
  assert.equal(stored?.component, "text_generation"); assert.deepEqual(stored?.metadata, { phase: "semantic_review" });
});
