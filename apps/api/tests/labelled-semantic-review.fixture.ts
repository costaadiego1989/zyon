import assert from "node:assert/strict";
import { prepareGeneratedTextReview } from "@zyon/conversation-engine";
import type { SemanticReviewInput } from "@zyon/contracts";
import { validateHypothesisSafety } from "../src/modules/revenue-manager/domain/services/hypothesis-validator.service.js";

/** Historical cases keep their explicit human labels. No words are graded here.
 * These doubles prove enforcement/provenance; they do not measure an LLM. */
export async function labelledReview(candidate: string, scope: SemanticReviewInput["scope"], kind: SemanticReviewInput["kind"],
  policy: SemanticReviewInput["policy"], allowed: boolean, identity = { merchantId: "m", sessionId: "s" }) {
  const binding = await prepareGeneratedTextReview({ schemaVersion: 1, scope, kind, ...identity, contextVersion: "labelled-test",
    candidate, userRequest: "Explicit human-labelled fixture", policy, facts: [] }, async () => ({ allowed, reviewId: "human-labelled-test" }));
  if (allowed) assert.ok(binding);
  return binding;
}

export async function validateReviewedHypothesis(response: Parameters<typeof validateHypothesisSafety>[0],
  constraints: Parameters<typeof validateHypothesisSafety>[1], currentPrompt?: string) {
  const review = await labelledReview(JSON.stringify(response), "revenue", "prompt", { hypothesisContext: { constraints, currentPrompt: currentPrompt ?? null } }, true);
  validateHypothesisSafety(response, constraints, currentPrompt, review);
}
