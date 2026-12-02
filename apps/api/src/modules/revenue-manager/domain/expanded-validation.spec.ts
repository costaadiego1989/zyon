import test from "node:test";
import assert from "node:assert/strict";
import { hypothesisGenerationSchema } from "./services/hypothesis-generation.schema.js";
import { communicationPattern } from "./shared-strategy-learning.js";
import { executeStrategyPlannerTool, strategyPlannerTool } from "../infrastructure/strategy-planner-tool.js";

test("expanded learning: actual planner produces bounded labels without accepting free text as a pattern", () => {
  const catalog = { definition: "revenue-incentive-options-v1", merchantId: "m", runId: "run", studyHash: "hash", options: [] } as const;
  const request: any = { merchant_id: "m", current_prompt: "native control", incentive_options: catalog,
    constraints: { max_discount_percent: 10, allow_free_shipping: false } };
  const args = { selected_action: "communication_only", rationale: "Ajuda contextual", hypothesis_text: "Esclarecer o checkout",
    reasoning: "Uma proposta para revisão", name: "Ajuda", description: "Comparar comunicação",
    communication_addendum: "Esclareça as opções verificadas de entrega.", communication_pattern: "shipping_clarity" };
  const run = (pattern: unknown) => executeStrategyPlannerTool({ tool_calls: [{ id: "call", type: "function",
    function: { name: "submit_revenue_strategy", arguments: JSON.stringify({ ...args, communication_pattern: pattern }) } }] }, request);
  const result = run("shipping_clarity");
  assert.equal(result.communication_pattern, "shipping_clarity");
  assert.equal(result.template.variant_a.system_prompt, "native control");
  assert.equal(result.strategy_plan?.selectedAction, "communication_only");
  assert.equal(hypothesisGenerationSchema.safeParse(result).success, true);
  assert.equal(run(null).communication_pattern, null);
  for (const bad of ["do not explain shipping", "give_discount", {}, ["shipping_clarity"], true]) {
    assert.throws(() => run(bad), /INVALID_COMMUNICATION_PATTERN/);
    assert.equal(communicationPattern(bad), null);
  }
  const tool = strategyPlannerTool(catalog as any);
  assert.ok(Object.hasOwn(tool.function.parameters.properties, "communication_pattern"));
});
