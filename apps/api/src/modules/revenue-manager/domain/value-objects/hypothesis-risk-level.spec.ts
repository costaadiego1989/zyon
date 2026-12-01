import test from "node:test";
import assert from "node:assert/strict";
import { assessHypothesisRisk, shouldAutoApprove } from "./hypothesis-risk-level.js";
import { orchestrationDecision } from "../strategy-orchestration.js";
const proposal = (text: string) => ({ hypothesis_text: text, reasoning: "Proposta para análise", expected_lift_percent: 1,
  template: { name: text, description: text, variant_a: { name: "Controle", system_prompt: "Baseline", weight: 50, is_control: true },
    variant_b: { name: "Proposta", system_prompt: text, weight: 50, is_control: false } } });

test("residual risk unstructured proposals stay high without interpreting narrative words", () => {
  for (const text of ["Ajude o comprador.", "Não compartilhe senha ou CVV.", "Produto com 70% de cacau.", "O transporte fica por nossa conta."]) {
    const risk = assessHypothesisRisk(proposal(text)); assert.equal(risk, "high"); assert.equal(shouldAutoApprove(risk), false);
  }
});

test("residual risk communication scope is structural and never grants automatic approval", () => {
  const plan = orchestrationDecision({ definition: "revenue-incentive-options-v1", merchantId: "m", runId: "r", studyHash: "s", options: [] }, "communication_only", "Analisar ajuda contextual.");
  const risk = assessHypothesisRisk({ ...proposal("Não ofereça frete grátis nem solicite CVV."), strategy_plan: plan });
  assert.equal(risk, "medium"); assert.equal(shouldAutoApprove(risk), false);
  for (const strategy_plan of [{ ...plan, catalogHash: "invalid" }, { ...plan, selectedAction: "invented" }, { ...plan, tool: "approve" }]) {
    assert.equal(assessHypothesisRisk({ ...proposal("Ajuda"), strategy_plan } as never), "high");
  }
});
