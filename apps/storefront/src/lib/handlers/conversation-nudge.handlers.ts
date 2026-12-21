import type { Message } from "@/lib/viewmodels/useConversationViewModel/types";
import { getTriggerMessage, TRIGGER_MESSAGES } from "@/lib/trigger-messages";
import { checkoutApi } from "@/lib/api/api-client";

export interface FireNudgeParams {
  triggerEvent: "idle_30_seconds" | "exit_intent_detected";
  stage?: "cart" | "browsing";
  merchantId: string | null;
  conversationId: string | null;
  agentMode: "silent_until_trigger" | "proactive" | "manual_only" | undefined;
  widgetConfig: any;
  setMode: (mode: "intro" | "chat") => void;
  setMessages: (updater: (prev: Message[]) => Message[]) => void;
  setIsLoading: (value: boolean) => void;
  canFireTrigger: (mid: string, event: string, cooldown: number, conversationId?: string | null, sessionLimit?: number) => boolean;
  recordTriggerFired: (mid: string, event: string, conversationId?: string | null) => void;
  /** Owned merchant/conversation/nudge generation, independent of cart totals. */
  isCurrent?: () => boolean;
  /** Acquire generation only after policy permits this trigger. */
  onAdmitted?: () => void;
}

function buildConversionNudge(stage: "cart" | "browsing" | undefined, widgetConfig: any, triggerEvent: string): string | null {
  if (stage !== "cart") return null;
  const couponCode: string | undefined = widgetConfig?.triggerMessages?.[triggerEvent]?.couponCode;
  if (couponCode) {
    return `Seu pedido está quase fechado! 🎁 Use o cupom **${couponCode}** para verificar a condição especial do seu carrinho.`;
  }
  const progressive = widgetConfig?.progressiveDiscount;
  if (progressive?.enabled && progressive.stages) {
    const hasDiscount = Object.values(progressive.stages as Record<string, number>).some((n) => Number(n) > 0);
    if (hasDiscount) {
      return "Seu carrinho pode se qualificar para uma condição progressiva. Vou confirmar o benefício no próximo passo.";
    }
  }
  return "Seu pedido está quase lá — finalize agora e aproveite as condições especiais. 🛒";
}

function resolveFallback(stage: "cart" | "browsing" | undefined, widgetConfig: any, triggerEvent: string): string | undefined {
  const conversionText = buildConversionNudge(stage, widgetConfig, triggerEvent);
  if (conversionText) return conversionText;
  const customTrigger = widgetConfig?.triggerMessages?.[triggerEvent];
  const couponSuffix = customTrigger?.couponCode ? ` 🎁 Use o cupom **${customTrigger.couponCode}** para conferir as condições do seu carrinho.` : "";
  const base = customTrigger?.message || getTriggerMessage(triggerEvent) || TRIGGER_MESSAGES[triggerEvent];
  return base ? base + couponSuffix : undefined;
}

export function handleFireNudge(params: FireNudgeParams) {
  const { triggerEvent, stage, merchantId, conversationId, agentMode, widgetConfig, setMode, setMessages, setIsLoading, canFireTrigger, recordTriggerFired } = params;
  const isCurrent = params.isCurrent ?? (() => true);
  if (!isCurrent()) return;
  const appendMessage = (text: string) => {
    if (isCurrent()) setMessages((prev) => isCurrent()
      ? [...prev, { id: crypto.randomUUID(), role: "agent", text, ephemeral: true }] : prev);
  };

  const mid = merchantId || "";
  if (agentMode === "manual_only" || widgetConfig?.mode === "manual_only") return;
  if (Array.isArray(widgetConfig?.enabledTriggers) && !widgetConfig.enabledTriggers.includes(triggerEvent)) return;

  const cooldownMs = (widgetConfig?.cooldownSeconds ?? 120) * 1000;
  if (!canFireTrigger(mid, triggerEvent, cooldownMs, conversationId, widgetConfig?.maxInterventionsPerSession)) return;

  const custom = widgetConfig?.triggerMessages?.[triggerEvent]?.message?.trim();
  const fallback = custom ? resolveFallback("browsing", widgetConfig, triggerEvent) : resolveFallback(stage, widgetConfig, triggerEvent);
  if (!fallback) return;

  params.onAdmitted?.();
  if (!isCurrent()) return;
  recordTriggerFired(mid, triggerEvent, conversationId);
  setMode("chat");

  if (custom || !mid || !conversationId) {
    appendMessage(fallback);
    return;
  }

  setIsLoading(true);
  let settled = false;
  const reveal = (text: string) => {
    if (settled) return;
    settled = true;
    if (!isCurrent()) return;
    setIsLoading(false);
    appendMessage(text);
  };
  const fallbackTimer = setTimeout(() => reveal(fallback), 6000);

  checkoutApi
    .generateNudge(conversationId, mid, triggerEvent, stage ?? "browsing", fallback)
    .then((res) => {
      clearTimeout(fallbackTimer);
      reveal(res?.message?.trim() || fallback);
    })
    .catch(() => {
      clearTimeout(fallbackTimer);
      reveal(fallback);
    });
}
