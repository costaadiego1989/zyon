import type { OpenRouterChatRequest } from "@zyon/conversation-engine";

/** Explicitly labelled doubles only; this never judges the candidate text. */
export function bindReviewFixture(request: OpenRouterChatRequest, result: any) {
  let content = result?.content;
  try {
    const verdict = JSON.parse(content);
    if (verdict && typeof verdict === "object" && !Array.isArray(verdict)) content = JSON.stringify({
      reviewId: JSON.parse(request.messages[1].content!).reviewId, reason: "SUPPORTED", claims: [], mockDisclosure: "ABSENT", ...verdict,
    });
  } catch { /* Keep invalid protocol fixtures invalid. */ }
  return { ...result, content, ...(result?.usage ? { usageKnown: result.usageKnown ?? true } : {}) };
}

export function measuredCopyFixture(result: any) {
  return result && typeof result === "object" ? {
    finishReason: "stop", usageKnown: true, usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 }, ...result,
  } : result;
}

export const reviewFixtureScope = { merchantId: "fixture-merchant", sessionId: "fixture-session" };
export function reviewFixtureEnvelope(candidate: string, userRequest: string) {
  return { schemaVersion: 1, scope: "storefront", kind: "reply", ...reviewFixtureScope,
    contextVersion: "labelled-fixture-v1", candidate, userRequest, policy: {}, facts: [] };
}
