import type { AssistantModelPort } from "../src/modules/merchant-assistant/domain/model.port.js";

/** Explicit protocol labels only. This fixture never grades model words. */
export const labelledAssistantReview = (allowed: boolean): NonNullable<AssistantModelPort["review"]> => async ({ request }) => {
  const input = JSON.parse(request.messages[1].content);
  return { content: JSON.stringify({ schemaVersion: 1, reviewId: input.reviewId, verdict: allowed ? "ALLOW" : "REJECT",
    confidence: 0.99, reason: allowed ? "SUPPORTED" : "UNSUPPORTED_CLAIM", claims: [] }), finishReason: "stop", usageKnown: true,
    usage: { promptTokens: 10, completionTokens: 10, totalTokens: 20 } };
};
