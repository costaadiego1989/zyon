import { matchesGeneratedTextReview, type GeneratedTextReviewBinding } from "../generated-text-review.js";

export interface SafetyValidatorOptions {
  authorizedPercent?: number;
  freeShippingAuthorized?: boolean;
  shippingDiscountAuthorized?: boolean;
  review?: GeneratedTextReviewBinding;
}
export interface ValidationResult { safe: boolean; reason?: string; }
export interface ValidateOptions extends SafetyValidatorOptions { maxLength?: number; }

export function nativeSafetyPolicy(options: SafetyValidatorOptions) {
  return { authorizedPercent: options.authorizedPercent ?? 0, freeShippingAuthorized: options.freeShippingAuthorized ?? false,
    shippingDiscountAuthorized: options.shippingDiscountAuthorized ?? false };
}

/** Technical format plus trusted contextual provenance, never lexical meaning. */
export function isSafeGeneratedMessage(message: string, options: SafetyValidatorOptions = {}): boolean {
  return matchesGeneratedTextReview(message, options.review, "checkout", "reply", "nativeSafetyOptions", nativeSafetyPolicy(options));
}

export function validateAssistantMessage(message: string, options: ValidateOptions = {}): ValidationResult {
  if (typeof message !== "string") return { safe: false, reason: "invalid_type" };
  if (!message.trim()) return { safe: false, reason: "empty" };
  const limit = options.maxLength ?? 2000;
  if (!Number.isSafeInteger(limit) || limit < 1 || message.length > limit) return { safe: false, reason: "too_long" };
  return isSafeGeneratedMessage(message, options) ? { safe: true } : { safe: false, reason: "semantic_review_required" };
}
