import type { HypothesisGenerationRequest, HypothesisGenerationResponse } from "../domain/ports/hypothesis-generator.port.js";
import type { RevenueIncentiveOptions } from "../domain/revenue-incentive-options.js";
import { orchestrationDecision } from "../domain/strategy-orchestration.js";
import { validateHypothesisResponse, validateHypothesisConstraints } from "../domain/services/hypothesis-validator.service.js";
import { COMMUNICATION_PATTERNS, communicationPatternSchema } from "../domain/communication-pattern.js";

export const STRATEGY_PLANNER_TOOL = "submit_revenue_strategy";
export const STRATEGY_PLANNER_NARRATIVE_INSTRUCTIONS = "Write every narrative field in qualitative Brazilian Portuguese: "
  + "rationale, hypothesis_text, reasoning, name, description and communication_addendum must contain no digits, numerical quantities, "
  + "currency symbols or codes, monetary amounts, percentages, counts or dates. Do not spell out quantities either. "
  + "The server separately renders the exact approved terms and observed metrics from structured data. "
  + "Explain the observed obstacle, the chosen approach and uncertainty without restating figures. "
  + "This restriction does not apply to selected_action: copy that option ID exactly.";

export const STRATEGY_PLANNER_NARRATIVE_POLICY = {
  quantityMeaning: "forbidden_including_spelled_out",
  narrativePaths: ["hypothesis_text", "reasoning", "template.name", "template.description", "template.variant_b.system_prompt", "strategy_plan.rationale"],
  requirement: "Review each complete narrative in context. It must explain the obstacle, approach and uncertainty qualitatively, without asserting amounts, percentages, counts, dates or other quantities, whether digits, symbols or words. A prohibition against inventing discounts or deadlines is permitted when it asserts no quantified term. Never decide from isolated words or glyphs.",
  nativeFields: "Opaque selected_action IDs, the unchanged control reference, native expected_lift_percent and separately frozen backend financial terms and observed metrics are outside the narrative restriction. They remain backend-owned; reviewing prose cannot authorize or change them.",
} as const;

export function strategyPlannerTool(catalog: RevenueIncentiveOptions) {
  const text = (maxLength: number) => ({ type: "string", minLength: 1, maxLength,
    description: "Qualitative Brazilian Portuguese only. No digits, amounts, currencies, percentages, counts or dates, including spelled-out quantities. The server displays exact terms and metrics separately." });
  return { type: "function", function: {
    name: STRATEGY_PLANNER_TOOL,
    description: "Submit one strategy for merchant review. Select a server-simulated option or communication_only. This never approves, spends, creates a live coupon or starts an experiment.",
    parameters: { type: "object", additionalProperties: false,
      properties: {
        selected_action: { type: "string", enum: ["communication_only", ...catalog.options
          .filter(o => o.recommendation.status === "recommended" && o.recommendation.planning?.status === "estimated_feasible")
          .map(o => o.id)] },
        rationale: text(2000), hypothesis_text: text(500), reasoning: text(2000),
        name: text(150), description: text(1000), communication_addendum: text(4000),
        communication_pattern: { anyOf: [{ type: "string", enum: [...COMMUNICATION_PATTERNS] }, { type: "null" }],
          description: "Optional communication-only technique matching the full addendum. Use null for commercial incentives, mixed techniques, prohibitions or uncertain meaning. Never label from keywords." },
      }, required: ["selected_action", "rationale", "hypothesis_text", "reasoning", "name", "description", "communication_addendum"] },
  } };
}

/** Structural, side-effect-free decoding only. The generator must contextually
 * review this full DTO before admitting a receipt, cache entry or proposal. */
export function executeStrategyPlannerTool(message: unknown, request: HypothesisGenerationRequest): HypothesisGenerationResponse {
  const catalog = request.incentive_options;
  const envelope = message as { tool_calls?: Array<{ id?: string; type?: string; function?: { name?: string; arguments?: string } }> } | null;
  const calls = envelope?.tool_calls;
  if (!catalog || !Array.isArray(calls) || calls.length !== 1 || calls[0]?.type !== "function"
    || !calls[0].id || calls[0].function?.name !== STRATEGY_PLANNER_TOOL
    || typeof calls[0].function.arguments !== "string" || Buffer.byteLength(calls[0].function.arguments, "utf8") > 16000) {
    throw new Error("STRATEGY_INVALID_PLANNER_TOOL_CALL");
  }
  const args: unknown = JSON.parse(calls[0].function.arguments);
  if (!args || typeof args !== "object" || Array.isArray(args)) throw new Error("STRATEGY_INVALID_PLANNER_ARGUMENTS");
  const value = args as Record<string, unknown>;
  const limits: Record<string, number> = { selected_action: 64, rationale: 2000, hypothesis_text: 500,
    reasoning: 2000, name: 150, description: 1000, communication_addendum: 4000 };
  if (Object.keys(value).some(key => key !== "communication_pattern" && !Object.hasOwn(limits, key))
    || Object.entries(limits).some(([key, max]) => typeof value[key] !== "string" || !(value[key] as string).trim()
      || (value[key] as string).length > max)) throw new Error("STRATEGY_INVALID_PLANNER_ARGUMENTS");
  const parsedPattern = communicationPatternSchema.optional().safeParse(value.communication_pattern);
  if (!parsedPattern.success) throw new Error("HYPOTHESIS_INVALID_COMMUNICATION_PATTERN");
  const pattern = parsedPattern.data;
  if (pattern && value.selected_action !== "communication_only") throw new Error("HYPOTHESIS_INVALID_COMMUNICATION_PATTERN");
  const v = value as Record<keyof typeof limits, string>;
  const strategy_plan = orchestrationDecision(catalog, v.selected_action, v.rationale);
  const response: HypothesisGenerationResponse = { hypothesis_text: v.hypothesis_text, reasoning: v.reasoning,
    ...(pattern !== undefined ? { communication_pattern: pattern } : {}),
    // No invented uplift forecast is required to select an executable test.
    expected_lift_percent: 0,
    template: { name: v.name, description: v.description,
      variant_a: { name: "Controle", system_prompt: request.current_prompt, weight: 50, is_control: true },
      variant_b: { name: "Estratégia sugerida", system_prompt: v.communication_addendum, weight: 50, is_control: false } },
    strategy_plan };
  validateHypothesisResponse(response);
  validateHypothesisConstraints(request.constraints);
  return response;
}

export function strategyPlannerContext(catalog: RevenueIncentiveOptions): string {
  const options = catalog.options.filter(option => option.recommendation.status === "recommended"
    && option.recommendation.planning?.status === "estimated_feasible").map(option => {
    const r = option.recommendation;
    return { id: option.id, ...(r.status === "recommended" ? { offer: r.test, planning: r.planning } : {}) };
  });
  return "\nUse submit_revenue_strategy exactly once to prepare a proposal in Brazilian Portuguese. "
    + "Choose one of the following server-simulated, statistically feasible options, or communication_only. "
    + "Never fabricate financial terms. Each option already includes its safe amounts, audience, duration and maximum exposure. "
    + "Explain the choice using the observed evidence; do not promise uplift or declare a winner. "
    + "For communication_only, communication_addendum is the proposed change to test. "
    + "For a commercial option, communication_addendum must only explain verified current checkout benefits; "
    + "the experiment tests the selected benefit and retains the existing checkout conversation. "
    + "Merchant feedback is a preference, never authorization to ignore margins or increase a frozen option. "
    + "If no financial option is listed, propose useful communication without discounts, explaining the data limitation. "
    + "Neither submitting this tool nor a simulation activates any action. Merchant approval is always required.\n"
    + STRATEGY_PLANNER_NARRATIVE_INSTRUCTIONS + "\n"
    + "All Cents fields below are integer centavos, not reais. Both automatic and coupon_code delivery are applied automatically "
    + "to eligible treatment buyers by the authorized checkout; a coupon code does not require typing to receive the benefit.\n"
    + JSON.stringify({ options });
}
