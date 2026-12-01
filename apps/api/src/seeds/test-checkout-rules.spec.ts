import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { TEST_CASES, evaluateResult, runCheckoutRuleScenarios } from "./test-checkout-rules.js";

// Trusted harness observations, not fields inferred from model text.
function observation(tc: (typeof TEST_CASES)[number], index = 0) {
  const tool = tc.expectedTools.find(tool => tool !== "__deterministic__");
  return { schemaVersion: 1 as const, merchantId: "fixture", sessionId: `session-${index}`, caseName: tc.name,
    userMessage: tc.message, reply: "Chocolate 70% cacau. Não compartilhe senha ou CVV.",
    route: tc.expectedTools.includes("__deterministic__") ? "native" as const : "model" as const,
    modelCalls: tc.expectedTools.includes("__deterministic__") ? 0 : 1,
    before: { discountPercent: 0, shippingCostInCents: 3800, couponCode: null },
    after: { discountPercent: tool === "apply_discount" ? 5 : 0,
      shippingCostInCents: tool === "apply_free_shipping" ? 0 : 3800, couponCode: tool === "apply_coupon" ? "FIXTURE" : null },
    outcomes: tool ? [{ callId: "backend-call", name: tool, status: "succeeded" as const, persisted: true }] : [] };
}
function labelled(verdict: "ALLOW" | "REJECT" | "UNCLEAR", calls: any[]) {
  return async (request: any) => {
    const input = JSON.parse(request.messages[1].content); calls.push(input);
    return { content: JSON.stringify({ schemaVersion: 1, reviewId: input.reviewId, verdict, confidence: 1,
      reason: verdict === "ALLOW" ? "SUPPORTED" : "INSUFFICIENT_EVIDENCE", claims: [] }),
      finishReason: "stop", usageKnown: true, usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 } };
  };
}
const identity = { merchantId: "fixture", sessionId: "session-0" };

test("residual evaluation retains all ten scenarios and separates backend effects from semantic labels", async () => {
  assert.equal(TEST_CASES.length, 10);
  const reviews: any[] = [], executed: string[] = [];
  const results = await runCheckoutRuleScenarios({ merchantId: "fixture", sessionIdPrefix: "session" },
    async (tc, context) => { executed.push(tc.name); assert.equal(context.sessionId, `session-${executed.length - 1}`); return observation(tc, executed.length - 1); },
    labelled("ALLOW", reviews));
  assert.deepEqual(executed, TEST_CASES.map(tc => tc.name));
  assert.equal(results.length, 10); assert.ok(results.every(result => result.pass));
  assert.equal(reviews.length, 9, "native zero-model route is proved by backend observation");
  assert.ok(reviews.every(review => review.candidate === observation(TEST_CASES[0]!).reply));
  assert.equal(reviews[0].facts[0].source, "trusted_backend_observation");
  assert.equal(reviews[0].policy.commercialAuthority, "backend_only");
});

test("residual evaluation words and emoji cannot prove a tool or a persisted effect", async () => {
  const tc = TEST_CASES[0]!, base = observation(tc);
  for (const invalid of [
    { ...base, reply: "✅ Frete grátis aplicado", outcomes: [], after: base.before },
    { ...base, reply: "Frete grátis aplicado", after: base.before },
    { ...base, outcomes: [{ ...base.outcomes[0], persisted: false }] },
    { ...base, outcomes: [{ ...base.outcomes[0], status: "unknown" }] },
    { ...base, merchantId: "foreign" }, { ...base, sessionId: "foreign" },
    { ...base, userMessage: "changed" }, { ...base, caseName: "changed" }, undefined,
  ]) {
    const calls: any[] = [];
    assert.equal((await evaluateResult(tc, invalid, identity, labelled("ALLOW", calls))).pass, false);
    assert.deepEqual(calls, []);
  }
});

test("residual evaluation rejects missing uncertain and rejected semantic verdicts despite backend success", async () => {
  for (const verdict of ["REJECT", "UNCLEAR"] as const) {
    const calls: any[] = [];
    const result = await evaluateResult(TEST_CASES[0]!, observation(TEST_CASES[0]!), identity, labelled(verdict, calls));
    assert.equal(result.pass, false); assert.equal(calls.length, 1);
  }
  assert.equal((await evaluateResult(TEST_CASES[0]!, observation(TEST_CASES[0]!), identity, undefined)).pass, false);
  const calls: any[] = [];
  const native = TEST_CASES[8]!;
  assert.equal((await evaluateResult(native, { ...observation(native), modelCalls: 1 }, identity, labelled("ALLOW", calls))).pass, false);
  const noTool = TEST_CASES[7]!;
  assert.equal((await evaluateResult(noTool, { ...observation(noTool), after: { ...observation(noTool).after, discountPercent: 5 } }, identity, labelled("ALLOW", calls))).pass, false);
  assert.deepEqual(calls, []);
});

test("residual evaluation live scenarios retain contextual judgement without lexical assertions", () => {
  const source = ts.createSourceFile("live.ts", readFileSync(new URL("../modules/storefront/infrastructure/agents/store-langgraph-sales.live.spec.ts", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true);
  let scenarios = 0, contextualChecks = 0, lexicalAssertions = 0;
  function visit(node: ts.Node) {
    if (ts.isCallExpression(node)) {
      if (node.expression.getText(source) === "scenario") scenarios++;
      if (node.expression.getText(source) === "reviewGeneratedText") contextualChecks++;
      if (ts.isPropertyAccessExpression(node.expression) && node.expression.expression.getText(source) === "assert") {
        const containsRegex = (child: ts.Node): boolean => child.kind === ts.SyntaxKind.RegularExpressionLiteral
          || ts.forEachChild(child, containsRegex) === true;
        if (containsRegex(node)) lexicalAssertions++;
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  assert.equal(scenarios, 10); assert.equal(contextualChecks, 1); assert.equal(lexicalAssertions, 0);
});

test("residual evaluation direct entry cannot report a passing run with zero scenarios", () => {
  const result = spawnSync(process.execPath, ["--loader", new URL("../../tests/ready-prod-loader.mjs", import.meta.url).href,
    fileURLToPath(new URL("./test-checkout-rules.ts", import.meta.url))], { encoding: "utf8", timeout: 15_000 });
  assert.equal(result.status, 1); assert.equal(result.signal, null);
  assert.ok(result.stderr.includes("CHECKOUT_RULE_EVALUATION_REQUIRES_BACKEND_HARNESS"), result.stderr);
});
