import type { StoreAgentIntent } from "../../domain/contracts/storefront-intent.schemas.js";
export type { StoreAgentIntent } from "../../domain/contracts/storefront-intent.schemas.js";

export interface ClassifyIntentResult {
  intent: StoreAgentIntent;
  confidence: number;
  matchedKeywords: string[];
}

/** Synchronous compatibility boundary has no semantic evidence. Active agent
 * routing uses the existing validated contextual preflight in both modes. */
export function classifyIntent(_message: string): ClassifyIntentResult {
  return { intent: "COMPLEX_QUESTION", confidence: 0, matchedKeywords: [] };
}

/**
 * Map intent to a model preference for hybrid routing.
 *
 * Fast intents (GREETING, PRODUCT_SEARCH) → use fast model (Sonnet 3.5).
 * Complex intents (COMPLEX_QUESTION, NEGOTIATE_PRICE) → use stronger model (Opus).
 */
export function getModelForIntent(intent: StoreAgentIntent): "fast" | "strong" {
  switch (intent) {
    case "GREETING":
    case "PRODUCT_SEARCH":
    case "ADD_CART":
    case "ORDER_STATUS":
      return "fast";

    case "COMPARE_PRODUCTS":
    case "NEGOTIATE_PRICE":
    case "RECOMMEND_PERSONALIZED":
    case "RETURN_REQUEST":
    case "COMPLEX_QUESTION":
      return "strong";

    default:
      return "fast";
  }
}
