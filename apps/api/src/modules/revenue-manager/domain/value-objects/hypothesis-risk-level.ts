import type { HypothesisGenerationResponse } from "../ports/hypothesis-generator.port.js";
import { assertOrchestrationShape } from "../strategy-orchestration.js";

export type HypothesisRiskLevel = "low" | "medium" | "high";

/** Unstructured proposals cannot establish financial authorization or bounded risk. */
export function assessHypothesisRisk(proposal: HypothesisGenerationResponse, _currentPrompt?: string): HypothesisRiskLevel {
  const plan = proposal.strategy_plan;
  if (!plan || plan.selectedAction !== "communication_only") return "high";
  try { assertOrchestrationShape(plan); }
  catch { return "high"; }
  // This is a structural risk category, never a semantic approval of the prose.
  // The application separately reviews content and requires merchant approval.
  return "medium";
}

export function assessRiskLevel(expectedLiftPercent: number, maxDiscountInPrompt?: number): HypothesisRiskLevel {
  if (expectedLiftPercent >= 50 || (maxDiscountInPrompt !== undefined && maxDiscountInPrompt > 30)) {
    return "high";
  }
  if (expectedLiftPercent >= 10) {
    return "medium";
  }
  return "low";
}

export function shouldAutoApprove(riskLevel: HypothesisRiskLevel): boolean {
  return riskLevel === "low";
}
