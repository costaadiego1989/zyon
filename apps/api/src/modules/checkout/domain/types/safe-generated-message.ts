import { isSafeGeneratedMessage as packageIsSafeGeneratedMessage, type GeneratedTextReviewBinding } from "@zyon/conversation-engine";
import type { AuthorizedOffer } from "@zyon/shared-types";

export interface MessageSafetyResult { safe: boolean; reason?: string; }

/** Legacy compatibility only. Meaning requires a server-owned contextual receipt. */
export function isSafeGeneratedMessage(message: string, offer?: AuthorizedOffer, review?: GeneratedTextReviewBinding): MessageSafetyResult {
  return packageIsSafeGeneratedMessage(message, offer, review) ? { safe: true } : { safe: false, reason: "semantic_review_required" };
}
