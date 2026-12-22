import type { ResolvedIdlePolicy } from "@zyon/shared-types";

export function resolveIdleStyle(
  policy?: ResolvedIdlePolicy,
  identity?: { persona?: unknown; tone?: unknown } | null,
  experiment?: string,
) {
  if (!policy || policy.mode === "legacy") {
    if (experiment) return { experimentSystemPrompt: experiment };
    const agentTone = identity?.persona || identity?.tone;
    return agentTone ? { agentTone } : {};
  }
  if (policy.mode === "fixed") return {};
  if (policy.tone === "custom") return { agentTone: policy.customTone };
  if (policy.tone !== "inherit") return { agentTone: policy.tone };
  const style = [identity?.tone, identity?.persona]
    .map(value => typeof value === "string" ? value.trim() : "")
    .filter(Boolean).join(" · ");
  return { agentTone: style || "consultative" };
}
