import { matchesGeneratedTextReview, type GeneratedTextReviewBinding } from "@zyon/conversation-engine";

export type PromptValidatorPort = { validateVariantPrompt(prompt: string, review?: GeneratedTextReviewBinding): boolean; };
export type PromptValidationResult = { valid: boolean; blockedPattern?: string; };

/** Pure compatibility API. Prompt preparation reviews meaning outside entities. */
export class PromptValidator implements PromptValidatorPort {
  /** @deprecated Lexical patterns cannot approve or reject model meaning. */
  constructor(_additionalPatterns?: RegExp[]) {}

  validateVariantPrompt(prompt: string, review?: GeneratedTextReviewBinding): boolean {
    return typeof prompt === "string" && prompt.trim().length > 0 && prompt.length <= 20_000
      && matchesGeneratedTextReview(prompt, review, "experiments", "prompt", "authority", "backend_only");
  }

  validateWithDetails(prompt: string, review?: GeneratedTextReviewBinding): PromptValidationResult {
    if (typeof prompt !== "string" || !prompt.trim() || prompt.length > 20_000) return { valid: false, blockedPattern: "empty_or_invalid" };
    return this.validateVariantPrompt(prompt, review) ? { valid: true } : { valid: false, blockedPattern: "semantic_review_required" };
  }
}
