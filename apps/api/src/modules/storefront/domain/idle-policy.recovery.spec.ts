import assert from "node:assert/strict";
import test from "node:test";
import { resolveIdleStyle } from "./idle-policy.js";

const agent = { persona: "Atendimento premium", tone: "friendly" };

test("Zyon_IDL_04", () => {
  assert.deepEqual(resolveIdleStyle({ mode: "ai", revision: 1, tone: "direct" }, agent, "promo"), { agentTone: "direct" });
  assert.deepEqual(resolveIdleStyle({ mode: "ai", revision: 2, tone: "inherit" }, agent, "promo"),
    { agentTone: "friendly · Atendimento premium" });
  assert.deepEqual(resolveIdleStyle({ mode: "ai", revision: 3, tone: "custom", customTone: "Gentil, sem emojis" }, agent),
    { agentTone: "Gentil, sem emojis" });
});

test("legacy alone uses experiment before persona before tone and never adds a missing style", () => {
  assert.deepEqual(resolveIdleStyle(undefined, agent, "promo"), { experimentSystemPrompt: "promo" });
  assert.deepEqual(resolveIdleStyle({ mode: "legacy", revision: 0 }, agent), { agentTone: agent.persona });
  assert.deepEqual(resolveIdleStyle(undefined, { tone: "technical" }), { agentTone: "technical" });
  assert.deepEqual(resolveIdleStyle(undefined), {});
  assert.deepEqual(resolveIdleStyle({ mode: "fixed", revision: 1, text: "Oi!" }, agent, "promo"), {});
});

test("inherit uses the default agent style without an identity and rejects malformed identity fields", () => {
  const policy = { mode: "ai", revision: 1, tone: "inherit" } as const;
  assert.deepEqual(resolveIdleStyle(policy), { agentTone: "consultative" });
  assert.deepEqual(resolveIdleStyle(policy, { tone: 42, persona: " " }), { agentTone: "consultative" });
  assert.deepEqual(resolveIdleStyle(policy, { persona: "Atenciosa" }), { agentTone: "Atenciosa" });
});
