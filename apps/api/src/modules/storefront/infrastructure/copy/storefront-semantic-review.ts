import type { CostTracker, OpenRouterProvider } from "@zyon/conversation-engine";
import { semanticReviewJsonSchema } from "@zyon/contracts";
import { reviewGeneratedText } from "../../../../shared/llm/semantic-review.js";
import { observeStorefrontChat, recordStorefrontDecision } from "../observability/storefront-observation.js";

export interface StorefrontReviewBudget { tracker: Pick<CostTracker, "canAfford" | "record" | "pricing">; reservedCents: number }

/** A bound contextual verdict never authorizes commerce or tools. */
export async function reviewStorefrontReply(provider: Pick<OpenRouterProvider, "chat">, raw: unknown,
  options: { model: string; mode: "json_object" | "json_schema"; budget: StorefrontReviewBudget }) {
  const review = await reviewGeneratedText(request => {
    const prompt = JSON.parse(request.messages[0].content);
    return observeStorefrontChat(provider, { ...request, model: options.model,
      messages: [{ role: "system", content: JSON.stringify({ ...prompt, id: "storefront.reply-review" }) }, ...request.messages.slice(1)],
      responseFormat: options.mode === "json_schema"
        ? { type: "json_schema", json_schema: { name: "commerce_semantic_review_v1", strict: true, schema: semanticReviewJsonSchema } }
        : request.responseFormat }, "primary", "output_review", options.model);
  }, raw, { budget: options.budget });
  if (!review.allowed) recordStorefrontDecision("validation", "fallback", "safety_rejected", { phase: "output_review" });
  return review;
}
