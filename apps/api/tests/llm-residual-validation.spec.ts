import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { prepareGeneratedTextReview } from "@zyon/conversation-engine";
import { PromptValidator } from "../src/modules/experiments/domain/services/prompt-validator.service.js";
import { validateHypothesisSafety } from "../src/modules/revenue-manager/domain/services/hypothesis-validator.service.js";
import { validateStorefrontMessage } from "../src/modules/storefront/domain/tools/safety-validator.js";
import { isSafeGeneratedMessage } from "../src/modules/checkout/domain/types/safe-generated-message.js";
import * as discovery from "../src/modules/storefront/domain/services/sales-discovery.js";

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

test("residual inventory distinguishes semantic boundaries from technical and routing regex", () => {
  const root = new URL("../../../", import.meta.url);
  const boundaries = [
    ["apps/api/src/modules/experiments/domain/services/prompt-validator.service.ts", "semantic receipt"],
    ["apps/api/src/modules/revenue-manager/domain/services/hypothesis-validator.service.ts", "semantic receipt and native constraints"],
    ["apps/api/src/modules/revenue-manager/domain/value-objects/hypothesis-risk-level.ts", "structured scope"],
    ["apps/api/src/seeds/test-checkout-rules.ts", "backend evidence and contextual review"],
  ] as const;
  for (const [file, purpose] of boundaries) {
    const source = ts.createSourceFile(file, readFileSync(new URL(file, root), "utf8"), ts.ScriptTarget.Latest, true);
    const regex: string[] = [];
    function visit(node: ts.Node) {
      if (node.kind === ts.SyntaxKind.RegularExpressionLiteral || ((ts.isNewExpression(node) || ts.isCallExpression(node))
        && ["RegExp", "globalThis.RegExp"].includes(node.expression.getText(source)))) regex.push(node.getText(source));
      ts.forEachChild(node, visit);
    }
    visit(source); assert.deepEqual(regex, [], `${file}: ${purpose}`);
  }
  // This syntax inventory guards mechanisms in known boundaries. It does not
  // grade model prose or claim every regex in the repository is an error.
  const { parseSalesDiscoveryQuestion, allowsSalesDiscovery } = discovery;
  assert.equal(parseSalesDiscoveryQuestion({ question: "Não compartilhe senha. Qual opção", replies: ["Cacau 70%"] })?.replies[0], "Cacau 70%");
  assert.equal(parseSalesDiscoveryQuestion({ question: "<script>", replies: [] }), null);
  assert.equal(allowsSalesDiscovery("Finalizar compra"), false, "raw user routing remains separate from output approval");
});

test("residual regression explicit human labels never replace native offer identity or receipt provenance", async () => {
  const offer = { id: "native", merchantId: "m", sessionId: "s", approved: true, type: "discount_percent" as const,
    value: 10, reason: "backend_authorized", marginAfterOffer: 0.5, expiresAt: "2999-01-01T00:00:00Z" };
  let labels = 0;
  const input = { schemaVersion: 1 as const, scope: "checkout" as const, kind: "reply" as const,
    merchantId: "m", sessionId: "s", contextVersion: "current", candidate,
    userRequest: "Explicit human-labelled enforcement fixture; not real-model accuracy", policy: { authorizedOffer: offer }, facts: [] };
  const binding = await prepareGeneratedTextReview(input, async () => { labels++; return { allowed: true, reviewId: "human-labelled" }; });
  assert.equal(labels, 1); assert.ok(binding);
  assert.equal(isSafeGeneratedMessage(candidate, offer, binding).safe, true);
  assert.equal(isSafeGeneratedMessage(candidate, { ...offer, merchantId: "foreign" }, binding).safe, false);
  assert.equal(isSafeGeneratedMessage(candidate, { ...offer, sessionId: "foreign" }, binding).safe, false);
  assert.equal(isSafeGeneratedMessage(candidate, offer, structuredClone(binding)).safe, false);
  assert.equal(isSafeGeneratedMessage(`${candidate} changed`, offer, binding).safe, false);
});
