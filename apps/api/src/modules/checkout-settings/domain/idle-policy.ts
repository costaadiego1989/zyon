import type { CheckoutInterventionPolicy, IdleChannel, IdleMessage, IdleTone, ResolvedIdlePolicy } from "@zyon/shared-types";
import { CheckoutSettingsValidationError } from "./checkout-settings.errors.js";

export const IDLE_TONES: readonly IdleTone[] = [
  "inherit", "consultative", "friendly", "commercial", "premium", "direct", "technical", "custom",
];

export function idlePolicyFor(policy: CheckoutInterventionPolicy, channel: IdleChannel): ResolvedIdlePolicy {
  const saved = policy.idlePolicies?.[channel];
  return saved ? { ...saved } : { mode: "legacy", revision: 0 };
}

export function validateIdleSeconds(value: number): void {
  if (!Number.isInteger(value) || value < 10 || value > 3600) {
    throw new CheckoutSettingsValidationError("idle_seconds_out_of_range");
  }
}

function idleText(value: unknown, limit: number, code: string): string {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text || Array.from(text).length > limit) throw new CheckoutSettingsValidationError(code);
  return text;
}

export function validateIdlePolicy(input: {
  mode: unknown; text?: unknown; tone?: unknown; customTone?: unknown;
}): IdleMessage {
  if (input.mode === "fixed" && input.tone === undefined && input.customTone === undefined) {
    return { mode: "fixed", text: idleText(input.text, 300, "idle_text_invalid") };
  }
  if (input.mode !== "ai" || input.text !== undefined) {
    throw new CheckoutSettingsValidationError("idle_mode_invalid");
  }
  const tone = IDLE_TONES.find(value => value === input.tone);
  if (tone === "custom") {
    return { mode: "ai", tone, customTone: idleText(input.customTone, 200, "idle_custom_tone_invalid") };
  }
  if (!tone || input.customTone !== undefined) throw new CheckoutSettingsValidationError("idle_tone_invalid");
  return { mode: "ai", tone };
}
