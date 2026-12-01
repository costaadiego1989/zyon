import type { ChatCompletionPort, StructuredChatResult } from "../domain/ports/chat-completion.port.js";

/** Controlled integration double, never a model-quality grader. */
export function structuredSupportChat(complete: ChatCompletionPort["complete"], verdict = "ALLOW", humanHandoff: "REQUIRED" | "NOT_REQUIRED" | "UNCLEAR" = "NOT_REQUIRED"): ChatCompletionPort {
  return { complete, async completeStructured(request): Promise<StructuredChatResult | null> {
    const usage = { promptTokens: 20, completionTokens: 10, totalTokens: 30 };
    if (request.purpose === "semantic_review") {
      const input = JSON.parse(request.messages[1].content);
      return { content: JSON.stringify({ schemaVersion: 1, reviewId: input.reviewId, verdict, confidence: 1,
        reason: verdict === "ALLOW" ? "SUPPORTED" : "UNSUPPORTED_CLAIM", claims: [],
        ...(input.policy.handoffAssessmentRequired ? { humanHandoff } : {}) }), finishReason: "stop", usageKnown: true, usage };
    }
    const content = await complete(request.messages);
    if (content === null) return null;
    const planning = request.messages[0]?.content.startsWith('{"id":"business.answer-plan"');
    return { content: planning ? content : JSON.stringify({ schemaVersion: 1, message: content }), finishReason: "stop", usageKnown: true, usage };
  } };
}
