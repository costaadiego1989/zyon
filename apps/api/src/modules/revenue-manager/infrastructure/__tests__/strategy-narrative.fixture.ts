import assert from "node:assert/strict";
import { DEFAULT_MERCHANT_RULES } from "@zyon/shared-types";
import type { HypothesisGenerationRequest } from "../../domain/ports/hypothesis-generator.port.js";
import { LLMHypothesisGenerator } from "../hypothesis-generator.adapter.js";
import { captureCheckoutChatBaseline } from "../../../checkout/infrastructure/adapters/checkout-chat-baseline-capture.js";
import { checkoutBaselineReference, checkoutContractHash } from "../../../checkout/domain/services/checkout-chat-baseline.js";

/** Human-labelled protocol double for the actual generator/reviewer/cache path.
 * Verdicts are supplied by each scenario, never inferred from candidate words. */
export function narrativeFixture(input?: HypothesisGenerationRequest) {
  const environment = { ...process.env }, fetch = globalThis.fetch;
  Object.assign(process.env, { OPENAI_API_KEY: "fixture", OPENAI_MODEL: "fixture", OPENAI_BASE_URL: "https://fixture.invalid/v1" });
  delete process.env.DEEPSEEK_API_KEY;
  const merchantId = input?.merchant_id ?? "native-store", runId = input?.incentive_options?.runId ?? "native-run";
  const baseline = captureCheckoutChatBaseline({ merchantId, merchantName: "Fixture", rules: { normal: [], paymentFailed: [] },
    settingsHash: "native-settings", policyHash: checkoutContractHash(input?.constraints.merchant_rules ?? DEFAULT_MERCHANT_RULES) }, {
    ...process.env, REVENUE_CHECKOUT_CONTRACT_ENABLED: "true", CHECKOUT_BEHAVIOR_REVISION: "a".repeat(40), CHECKOUT_LLM_PROVIDER: "openai",
  })!;
  const request: HypothesisGenerationRequest = { merchant_id: merchantId, analysis_context: { runId, leaseToken: 1 },
    past_lessons: [],
    incentive_options: { definition: "revenue-incentive-options-v1", merchantId, runId, studyHash: "native-study", options: [] },
    observation: { id: "native-observation", merchant_id: merchantId, funnel: { conversion_rate: .1, total_sessions: 100, completed_order: 10 },
      abandonment: { abandonment_rate: .9, top_abandonment_objection: "unknown" }, cross_sell: { acceptance_rate: 0 },
      data_quality: {}, observation_window_start: "2030-09-01", observation_window_end: "2030-09-08" } as never,
    constraints: { max_discount_percent: 10, allow_free_shipping: false, max_running_experiments: 1, merchant_rules: DEFAULT_MERCHANT_RULES },
    ...input,
    checkout_baseline: baseline, current_prompt: checkoutBaselineReference(baseline),
  };
  let args: unknown, verdict: "ALLOW" | "REJECT" | "UNCLEAR" = "ALLOW", calls = 0, cache: any, saves = 0;
  const reviews: any[] = [];
  const generator = new LLMHypothesisGenerator({ cached: async () => cache,
    reserve: async () => ({ id: "native-reservation", maxOutputTokens: 4096 }), settle: async () => {},
    cache: async (_c: unknown, _m: unknown, value: unknown) => { cache = structuredClone(value); saves++; },
  } as never);
  globalThis.fetch = async (_url, init) => {
    calls++;
    const body = JSON.parse(String(init?.body));
    const usage = { prompt_tokens: 40, completion_tokens: 40, total_tokens: 80 };
    if (body.messages[0].content.includes('"commerce.semantic-review"')) {
      const review = JSON.parse(body.messages[1].content); reviews.push(review);
      assert.equal(review.policy.manualApprovalRequired, true);
      return Response.json({ usage, choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ schemaVersion: 1,
        reviewId: review.reviewId, verdict, confidence: 1, reason: verdict === "ALLOW" ? "SUPPORTED" : "UNSUPPORTED_CLAIM", claims: [] }) } }] });
    }
    return Response.json({ usage, choices: [{ finish_reason: "tool_calls", message: { content: null, tool_calls: [{
      id: "native-call", type: "function", function: { name: "submit_revenue_strategy", arguments: JSON.stringify(args) },
    }] } }] });
  };
  const defaults = { selected_action: "communication_only", rationale: "Ajuda contextual", hypothesis_text: "Esclarecer o checkout",
    reasoning: "Comparar a comunicação com o atendimento atual", name: "Clareza", description: "Proposta para revisão",
    communication_addendum: "Explique apenas as opções verificadas pelo checkout." };
  return { request, generator, reviews, defaults,
    get calls() { return calls; }, get cache() { return cache; }, get saves() { return saves; },
    setCache: (value: unknown) => { cache = structuredClone(value); },
    setVerdict: (value: typeof verdict) => { verdict = value; },
    generate: (value: unknown = defaults, label: typeof verdict = "ALLOW") => { args = value; verdict = label; cache = undefined; return generator.generate(request); },
    restore: () => { globalThis.fetch = fetch; process.env = environment; },
  };
}
