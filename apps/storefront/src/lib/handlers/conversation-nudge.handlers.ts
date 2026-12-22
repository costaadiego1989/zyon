import type { WidgetConfig } from "@/lib/widget-config";
import type { Message } from "@/lib/viewmodels/useConversationViewModel/types";
import { getTriggerMessage, TRIGGER_MESSAGES } from "@/lib/trigger-messages";
import { checkoutApi } from "@/lib/api/api-client";

export interface FireNudgeParams {
  triggerEvent: "idle_30_seconds" | "exit_intent_detected";
  stage?: "cart" | "browsing";
  merchantId: string | null;
  conversationId: string | null;
  agentMode: "silent_until_trigger" | "proactive" | "manual_only" | undefined;
  widgetConfig: WidgetConfig | null;
  refreshPolicy?: () => void;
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

// One in-flight request per conversation. A new activity invalidates its predecessor.
const activeIdle = new Map<string, () => boolean>();

async function presentIdle(params: FireNudgeParams, policy: NonNullable<WidgetConfig["idlePolicy"]>) {
  const { merchantId, conversationId, widgetConfig, stage = "browsing", triggerEvent } = params;
  if (!merchantId || !conversationId || !widgetConfig) return false;
  const { revision, mode } = policy;
  const key = JSON.stringify([merchantId, conversationId]);
  if (activeIdle.get(key)?.()) return false;
  const current = () => (params.isCurrent?.() ?? true) && params.conversationId === conversationId &&
    params.merchantId === merchantId && params.widgetConfig?.idlePolicy?.revision === revision &&
    params.widgetConfig.idlePolicy.mode === mode && params.agentMode !== "manual_only" &&
    params.widgetConfig.mode !== "manual_only" &&
    (!Array.isArray(params.widgetConfig.enabledTriggers) || params.widgetConfig.enabledTriggers.includes(triggerEvent));
  params.onAdmitted?.();
  if (!current()) return false;
  activeIdle.set(key, current);

  const custom = mode === "legacy" && widgetConfig.triggerMessages?.[triggerEvent]?.message?.trim();
  const request = (fallbackOnly: boolean) => checkoutApi.generateNudge(conversationId, merchantId,
    triggerEvent, stage, "", { revision, fallbackOnly });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 6000); });
    const reply = await Promise.race([request(Boolean(custom)).catch(error => {
      if (error?.message === "conversation_session_expired" ||
        (error?.status && error.status < 500 && error.status !== 429)) throw error;
      return null;
    }), timeout]);
    if (!current()) return false;
    // Recheck the same session and revision without a second model call.
    const response = reply ?? (mode === "fixed" || custom ? undefined : await request(true));
    if (!current() || !response || response.revision !== revision || response.stage !== stage) return false;
    const text = custom ? resolveFallback("browsing", widgetConfig, triggerEvent) : response.message?.trim();
    if (!text || (mode === "fixed" && text !== policy.text)) return false;
    if (!params.canFireTrigger(merchantId, triggerEvent, (widgetConfig.cooldownSeconds ?? 120) * 1000,
      conversationId, widgetConfig.maxInterventionsPerSession)) return false;
    const message: Message = { id: crypto.randomUUID(), role: "agent", text, ephemeral: true,
      ...(mode === "legacy" ? {} : { idleRevision: revision }) };
    params.setMode("chat");
    params.setMessages(prev => current() ? [...prev, message] : prev);
    params.recordTriggerFired(merchantId, triggerEvent, conversationId);
    return true;
  } catch (error) {
    if ((error as { status?: number })?.status === 409 && current()) params.refreshPolicy?.();
    return false;
  } finally {
    clearTimeout(timer);
    if (activeIdle.get(key) === current) activeIdle.delete(key);
  }
}

export function handleFireNudge(params: FireNudgeParams) {
  const { triggerEvent, stage, merchantId, conversationId, agentMode, widgetConfig, setMode, setMessages, setIsLoading, canFireTrigger, recordTriggerFired } = params;
  const isCurrent = params.isCurrent ?? (() => true);
  if (!isCurrent()) return false;
  const appendMessage = (text: string) => {
    if (isCurrent()) setMessages((prev) => isCurrent()
      ? [...prev, { id: crypto.randomUUID(), role: "agent", text, ephemeral: true }] : prev);
  };

  const mid = merchantId || "";
  if (agentMode === "manual_only" || widgetConfig?.mode === "manual_only") return false;
  if (Array.isArray(widgetConfig?.enabledTriggers) && !widgetConfig.enabledTriggers.includes(triggerEvent)) return false;

  const cooldownMs = (widgetConfig?.cooldownSeconds ?? 120) * 1000;
  if (!canFireTrigger(mid, triggerEvent, cooldownMs, conversationId, widgetConfig?.maxInterventionsPerSession)) return false;

  if (triggerEvent === "idle_30_seconds" && widgetConfig?.idlePolicy) {
    return presentIdle(params, widgetConfig.idlePolicy);
  }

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
