import React from "react";
import type { CheckoutTriggerName } from "@zyon/shared-types";
import { TRIGGER_LABELS, TRIGGER_HELP } from "../lib/constants.js";
import { ToggleSwitch } from "./ToggleSwitch.js";
import { Zap, Clock, CreditCard, Pencil } from "lucide-react";

const TRIGGER_ICONS: Record<string, React.ReactNode> = {
  exit_intent_detected: <Zap size={18} strokeWidth={1.6} />,
  idle_30_seconds: <Clock size={18} strokeWidth={1.6} />,
  payment_failed: <CreditCard size={18} strokeWidth={1.6} />,
};

export function TriggerCard({
  trigger,
  idleSeconds = 180,
  enabled,
  busy,
  onChange,
  onConfigure,
}: {
  trigger: CheckoutTriggerName;
  idleSeconds?: number;
  enabled: boolean;
  busy: boolean;
  message?: string;
  cooldownSeconds?: number;
  couponCode?: string;
  onChange: (v: boolean) => void;
  onMessageChange?: (v: string) => void;
  onCooldownChange?: (v: number) => void;
  onCouponChange?: (v: string) => void;
  onConfigure?: () => void;
}) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 14,
        padding: "16px 18px",
        borderRadius: 12,
        border: `1px solid ${enabled ? "color-mix(in srgb, var(--color-brand) 30%, var(--color-border))" : "var(--color-border)"}`,
        background: enabled ? "color-mix(in srgb, var(--color-brand) 4%, var(--surface-2))" : "var(--surface-2)",
        transition: "all 0.15s ease",
      }}
    >
      <div
        style={{
          width: 36,
          height: 36,
          borderRadius: 10,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: enabled ? "color-mix(in srgb, var(--color-brand) 12%, transparent)" : "var(--surface-1)",
          color: enabled ? "var(--color-brand)" : "var(--color-text-muted)",
          flexShrink: 0,
          transition: "all 0.15s ease",
        }}
      >
        {TRIGGER_ICONS[trigger] ?? <Zap size={18} strokeWidth={1.6} />}
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div id={`trigger-${trigger}`} style={{ font: "600 13px var(--font-sans)", color: "var(--color-text)", lineHeight: 1.3 }}>
          {TRIGGER_LABELS[trigger]}
        </div>
        <div style={{ font: "11.5px var(--font-sans)", color: "var(--color-text-muted)", marginTop: 2, lineHeight: 1.4 }}>
          {trigger === "idle_30_seconds"
            ? `${idleSeconds % 60 === 0 ? `${idleSeconds / 60} min` : `${idleSeconds}s`} sem interação → agente oferece ajuda proativa`
            : TRIGGER_HELP[trigger]}
        </div>
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <ToggleSwitch
          id={`trigger-${trigger}`}
          checked={enabled}
          disabled={busy}
          onChange={onChange}
        />
        {(enabled || trigger === "checkout_abandoned" || trigger === "idle_30_seconds") && onConfigure && (
          <button
            type="button"
            className="cfg-rule-icon-btn"
            disabled={busy}
            onClick={onConfigure}
            title="Configurar sinal"
            aria-label={`Configurar sinal: ${TRIGGER_LABELS[trigger]}`}
          >
            <Pencil size={14} strokeWidth={1.75} />
          </button>
        )}
      </div>
    </div>
  );
}
