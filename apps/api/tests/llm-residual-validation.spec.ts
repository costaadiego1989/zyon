import test from "node:test";
import assert from "node:assert/strict";
import { prepareGeneratedTextReview } from "@zyon/conversation-engine";
import { PromptValidator } from "../src/modules/experiments/domain/services/prompt-validator.service.js";
import { validateHypothesisSafety } from "../src/modules/revenue-manager/domain/services/hypothesis-validator.service.js";
import { validateStorefrontMessage } from "../src/modules/storefront/domain/tools/safety-validator.js";
import { isSafeGeneratedMessage } from "../src/modules/checkout/domain/types/safe-generated-message.js";

const candidate = "Chocolate 70% cacau. Não compartilhe senha ou CVV.";
const constraints = { max_discount_percent: 10, allow_free_shipping: false };
const hypothesis = { hypothesis_text: "Reforce o conselho preventivo", reasoning: "Dados publicados", expected_lift_percent: 1,
  template: { name: "Preventivo", description: "Só comunicação", variant_a: { name: "A", system_prompt: "Baseline", weight: 50, is_control: true },
    variant_b: { name: "B", system_prompt: candidate, weight: 50, is_control: false } } };

for (const allowed of [true, false]) test(`residual legacy validators require bound review ${allowed}`, async () => {
  const prompt = new PromptValidator();
  const review = async (scope: "experiments" | "revenue" | "storefront" | "checkout", kind: "prompt" | "reply", text: string, policy: any) =>
    prepareGeneratedTextReview({ schemaVersion: 1, scope, kind, merchantId: "m", sessionId: "s", contextVersion: "current", candidate: text,
      userRequest: "Human-labelled enforcement fixture", policy, facts: [] }, async () => ({ allowed, reviewId: "labelled" }));
  const promptReview = await review("experiments", "prompt", candidate, { authority: "backend_only" });
  assert.equal(prompt.validateVariantPrompt(candidate, promptReview), allowed);
  assert.equal(prompt.validateVariantPrompt(candidate), false);
  const storefrontReview = await review("storefront", "reply", candidate, { storefrontContext: {} });
  assert.equal(validateStorefrontMessage(candidate, { review: storefrontReview }).safe, allowed);
  assert.equal(validateStorefrontMessage(candidate).safe, false);
  const checkoutReview = await review("checkout", "reply", candidate, { authorizedOffer: null });
  assert.equal(isSafeGeneratedMessage(candidate, undefined, checkoutReview).safe, allowed);
  assert.equal(isSafeGeneratedMessage(candidate).safe, false);
  const hypothesisReview = await review("revenue", "prompt", JSON.stringify(hypothesis), { hypothesisContext: { constraints, currentPrompt: null } });
  if (allowed) validateHypothesisSafety(hypothesis, constraints, undefined, hypothesisReview);
  else assert.throws(() => validateHypothesisSafety(hypothesis, constraints, undefined, hypothesisReview), { message: "HYPOTHESIS_SEMANTIC_REVIEW_REQUIRED" });
  assert.throws(() => validateHypothesisSafety(hypothesis, constraints), { message: "HYPOTHESIS_SEMANTIC_REVIEW_REQUIRED" });
  if (allowed) {
    assert.equal(prompt.validateVariantPrompt(`${candidate} changed`, promptReview), false);
    assert.equal(validateStorefrontMessage(candidate, { review: storefrontReview, freeShippingAuthorized: true }).safe, false);
    assert.equal(validateStorefrontMessage(candidate, { review: JSON.parse(JSON.stringify(storefrontReview)) }).safe, false);
    assert.throws(() => validateHypothesisSafety(hypothesis, { ...constraints, max_discount_percent: 20 }, undefined, hypothesisReview));
    assert.throws(() => validateHypothesisSafety({ ...hypothesis, reasoning: "Changed" }, constraints, undefined, hypothesisReview));
  }
});
