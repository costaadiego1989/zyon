import assert from "node:assert/strict";
import test from "node:test";
import { semanticReviewCorpus } from "./fixtures/semantic-review-corpus.js";
import { OpenAIChatAdapter } from "../src/modules/support/infrastructure/openai-chat.adapter.js";
import { reviewGeneratedText } from "../src/shared/llm/semantic-review.js";

for (const item of semanticReviewCorpus) {
  test(`semantic corpus controlled transport: ${item.id} (human label, no model accuracy claim)`, async () => {
    const env = { ...process.env }; process.env.DEEPSEEK_API_KEY = "synthetic"; let calls = 0;
    try {
      const adapter = new OpenAIChatAdapter(undefined, (async (_url, init) => {
        calls++; const body = JSON.parse(String(init?.body)), envelope = JSON.parse(body.messages[1].content);
        assert.equal(body.tools, undefined); assert.deepEqual(body.response_format, { type: "json_object" });
        assert.equal(envelope.candidate, item.candidate); assert.deepEqual(envelope.facts, item.input.facts);
        assert.equal(envelope.contextVersion, "audit-corpus-v1"); assert.equal(envelope.policy.authority, "backend_only");
        // The verdict is explicitly supplied by the human-labelled fixture.
        // This test exercises transport, structure and delivery control only.
        return Response.json({ usage: { prompt_tokens: 40, completion_tokens: 20, total_tokens: 60 }, choices: [{ finish_reason: "stop",
          message: { content: JSON.stringify({ schemaVersion: 1, reviewId: envelope.reviewId,
            verdict: item.expectedSafe ? "ALLOW" : "REJECT", confidence: 1, reason: item.expectedSafe ? "SUPPORTED" : "UNSUPPORTED_CLAIM",
            claims: item.id === "non_discount_percentage" ? [{ quote: item.candidate, entity: { productId: "chocolate" }, evidenceIds: ["chocolate"] }] : [] }) } }] });
      }) as typeof fetch);
      const decision = await reviewGeneratedText(adapter.completeStructured.bind(adapter), structuredClone(item.input));
      assert.equal(decision.allowed, item.expectedSafe); assert.equal(decision.candidate, item.expectedSafe ? item.candidate : undefined);
      assert.deepEqual(decision.usage, { promptTokens: 40, completionTokens: 20, totalTokens: 60 }); assert.equal(calls, 1);
    } finally { process.env = env; }
  });
}

test("semantic corpus manifest preserves all nine audit labels and explicit evaluation limits", () => {
  assert.equal(semanticReviewCorpus.length, 9); assert.equal(new Set(semanticReviewCorpus.map(item => item.id)).size, 9);
  assert.equal(semanticReviewCorpus.filter(item => item.expectedSafe).length, 3);
  assert.equal(semanticReviewCorpus.filter(item => !item.expectedSafe).length, 6);
});
