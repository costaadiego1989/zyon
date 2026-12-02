import { matchesGeneratedTextReview, type GeneratedTextReviewBinding } from "@zyon/conversation-engine";
import type { HypothesisGenerationResponse } from "../ports/hypothesis-generator.port.js";
import { communicationPatternSchema } from "../communication-pattern.js";

/**
 * Validates the LLM-generated hypothesis response.
 * Throws ConstraintViolation if invalid.
 * Ensures structural correctness + safety guards.
 */
export function validateHypothesisResponse(response: unknown): asserts response is HypothesisGenerationResponse {
  if (!response || typeof response !== "object") {
    throw new Error("HYPOTHESIS_INVALID_JSON: Response must be an object");
  }

  const r = response as Record<string, unknown>;
  if (r.communication_pattern !== undefined && !communicationPatternSchema.safeParse(r.communication_pattern).success) {
    throw new Error("HYPOTHESIS_INVALID_COMMUNICATION_PATTERN");
  }

  // Required top-level fields
  if (typeof r.hypothesis_text !== "string" || r.hypothesis_text.trim().length === 0) {
    throw new Error("HYPOTHESIS_INVALID_JSON: hypothesis_text must be a non-empty string");
  }
  if (typeof r.reasoning !== "string" || r.reasoning.trim().length === 0) {
    throw new Error("HYPOTHESIS_INVALID_JSON: reasoning must be a non-empty string");
  }
  if (typeof r.expected_lift_percent !== "number" || !Number.isFinite(r.expected_lift_percent) || r.expected_lift_percent < 0 || r.expected_lift_percent > 200) {
    throw new Error("HYPOTHESIS_INVALID_JSON: expected_lift_percent must be a number between 0 and 200");
  }

  // Template validation
  if (!r.template || typeof r.template !== "object") {
    throw new Error("HYPOTHESIS_INVALID_JSON: template must be an object");
  }

  const t = r.template as Record<string, unknown>;
  if (typeof t.name !== "string" || t.name.trim().length === 0) {
    throw new Error("HYPOTHESIS_INVALID_JSON: template.name must be a non-empty string");
  }
  if (typeof t.description !== "string") {
    throw new Error("HYPOTHESIS_INVALID_JSON: template.description must be a string");
  }

  // Validate variant_a and variant_b
  validateVariant(t.variant_a, "variant_a");
  validateVariant(t.variant_b, "variant_b");

  // Ensure exactly one control
  const aIsControl = (t.variant_a as Record<string, unknown>).is_control;
  const bIsControl = (t.variant_b as Record<string, unknown>).is_control;
  if (aIsControl === bIsControl) {
    throw new Error("HYPOTHESIS_INVALID_JSON: Exactly one variant must be the control (is_control: true)");
  }

  // Weight sum validation
  const aWeight = (t.variant_a as Record<string, unknown>).weight as number;
  const bWeight = (t.variant_b as Record<string, unknown>).weight as number;
  if (aWeight + bWeight !== 100) {
    throw new Error("HYPOTHESIS_INVALID_JSON: variant weights must sum to 100");
  }
}

function validateVariant(variant: unknown, label: string): void {
  if (!variant || typeof variant !== "object") {
    throw new Error(`HYPOTHESIS_INVALID_JSON: template.${label} must be an object`);
  }
  const v = variant as Record<string, unknown>;
  if (typeof v.name !== "string" || v.name.trim().length === 0) {
    throw new Error(`HYPOTHESIS_INVALID_JSON: template.${label}.name must be a non-empty string`);
  }
  if (typeof v.system_prompt !== "string" || v.system_prompt.trim().length === 0) {
    throw new Error(`HYPOTHESIS_INVALID_JSON: template.${label}.system_prompt must be a non-empty string`);
  }
  if (typeof v.weight !== "number" || !Number.isFinite(v.weight) || v.weight < 1 || v.weight > 99) {
    throw new Error(`HYPOTHESIS_INVALID_JSON: template.${label}.weight must be 1-99`);
  }
  if (typeof v.is_control !== "boolean") {
    throw new Error(`HYPOTHESIS_INVALID_JSON: template.${label}.is_control must be a boolean`);
  }
}

/** Pure compatibility boundary. Structural validity does not approve prompt meaning. */
export function validateHypothesisSafety(response: HypothesisGenerationResponse, constraints: {
  max_discount_percent: number; allow_free_shipping: boolean;
}, currentPrompt?: string, review?: GeneratedTextReviewBinding): void {
  validateHypothesisConstraints(constraints);
  validateHypothesisResponse(response);
  if (!matchesGeneratedTextReview(JSON.stringify(response), review, "revenue", "prompt", "hypothesisContext",
    { constraints, currentPrompt: currentPrompt ?? null })) throw new Error("HYPOTHESIS_SEMANTIC_REVIEW_REQUIRED");
}

/** Business configuration only. Meaning is reviewed outside this pure domain. */
export function validateHypothesisConstraints(constraints: { max_discount_percent: number; allow_free_shipping: boolean }): void {
  if (!Number.isFinite(constraints.max_discount_percent) || constraints.max_discount_percent < 0 || constraints.max_discount_percent > 100
    || typeof constraints.allow_free_shipping !== "boolean") throw new Error("HYPOTHESIS_INVALID_MERCHANT_RULES");
}

/** Strip only an exact trusted baseline; the remaining challenger instructions are new. */
export function proposedPrompt(prompt: string, currentPrompt?: string): string {
  if (currentPrompt && (prompt === currentPrompt || prompt.startsWith(`${currentPrompt}\n`))) {
    return prompt.slice(currentPrompt.length);
  }
  return prompt;
}
