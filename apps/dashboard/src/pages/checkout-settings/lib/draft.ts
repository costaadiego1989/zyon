import {
  conversionFeatures,
  conversionChannels,
  type ConversionPolicy,
  type ConversionChannel,
  type ConversionSettings,
} from "@zyon/shared-types";
import type {
  CheckoutSettings,
  CheckoutSettingsMode,
  CheckoutSettingsPatch,
  CheckoutTriggerName,
  CheckoutWidgetPosition,
} from "@zyon/shared-types";
import { ALL_TRIGGERS, TRIGGER_FIXED_PRIORITIES } from "./constants.js";
import { changedFields } from "../../../lib/config-patch.js";

export interface AdvancedRule {
  productId?: string;
  id: string;
  name: string;
  conditions: Array<{ field: string; operator: string; value: string | number | boolean }>;
  action: { type: string; params: Record<string, string | number> };
  enabled: boolean;
  priority: number;
}

export function conversionPolicy(settings: ConversionSettings, channel: ConversionChannel): ConversionPolicy {
  return (
    settings[channel] ?? {
      strategy: "savings",
      intelligent: false,
      features: {
        coupon: false,
        countdown: false,
        shipping: false,
        reviews: false,
        complement: false,
        payment: false,
        cashback: false,
        savings: false,
      },
    }
  );
}

export function editConversion(
  settings: ConversionSettings,
  channel: ConversionChannel,
  patch: Partial<ConversionPolicy>
): ConversionSettings {
  return { ...settings, [channel]: { ...conversionPolicy(settings, channel), ...patch } };
}

export function recommendConversion(settings: ConversionSettings, channel: ConversionChannel): ConversionSettings {
  const features = { ...conversionPolicy(settings, channel).features };
  for (const feature of conversionFeatures) features[feature] = true;
  return editConversion(settings, channel, { intelligent: true, features });
}

export function applyStrategyToBoth(settings: ConversionSettings, channel: ConversionChannel): ConversionSettings {
  const { strategy } = conversionPolicy(settings, channel);
  return editConversion(editConversion(settings, "storefront", { strategy }), "whatsapp", { strategy });
}

export interface Draft {
  conversion: ConversionSettings;
  mode: CheckoutSettingsMode;
  openWidgetOnTrigger: boolean;
  startMinimized: boolean;
  position: CheckoutWidgetPosition;
  initialDelaySeconds: number;
  minimumAbandonmentScore: number;
  cooldownSeconds: number;
  idleSeconds: number;
  assistance: { pix: boolean; installments: boolean; unavailableProduct: boolean; humanHandoff: boolean };
  maxInterventionsPerSession: number;
  triggers: Record<CheckoutTriggerName, { enabled: boolean; message?: string; cooldownSeconds?: number; couponCode?: string }>;
  suppressAfterOfferAccepted: boolean;
  respectBuyerOptOut: boolean;
  minimumCartValue: number;
  progressiveDiscountEnabled: boolean;
  progressiveMaxPercent: number;
  progressiveInitialCouponPercent: number;
  progressiveExitIntentPercent: number;
  progressiveAbandonedCartPercent: number;
  progressivePaymentNudgePercent: number;
  fabColor: string;
  inviteText: string;
  showCartBadge: boolean;
  checkoutReturnUrl: string;
  advancedRules: AdvancedRule[];
}

export const DEFAULT_DRAFT: Draft = {
  conversion: {},
  mode: "silent_until_trigger",
  openWidgetOnTrigger: true,
  startMinimized: true,
  position: "bottom_right",
  initialDelaySeconds: 4,
  minimumAbandonmentScore: 0.6,
  cooldownSeconds: 90,
  idleSeconds: 180,
  assistance: { pix: true, installments: true, unavailableProduct: true, humanHandoff: true },
  maxInterventionsPerSession: 3,
  triggers: {
    shipping_objection_detected: { enabled: true },
    coupon_field_clicked: { enabled: true },
    payment_failed: { enabled: true },
    exit_intent_detected: { enabled: true },
    idle_30_seconds: { enabled: false },
    checkout_abandoned: { enabled: true },
  },
  suppressAfterOfferAccepted: true,
  respectBuyerOptOut: true,
  minimumCartValue: 0,
  progressiveDiscountEnabled: false,
  progressiveMaxPercent: 20,
  progressiveInitialCouponPercent: 7,
  progressiveExitIntentPercent: 10,
  progressiveAbandonedCartPercent: 15,
  progressivePaymentNudgePercent: 7,
  fabColor: "#3b82f6",
  inviteText: "Posso ajudar?",
  showCartBadge: true,
  checkoutReturnUrl: "",
  advancedRules: [],
};


export function settingsToDraft(s: CheckoutSettings): Draft {
  const triggers = Object.fromEntries(
    ALL_TRIGGERS.map((t) => {
      const rule = s.triggerRules.find((r) => r.trigger === t);
      return [t, { enabled: rule?.enabled ?? false, message: rule?.message, cooldownSeconds: rule?.cooldownSeconds, couponCode: rule?.couponCode }];
    })
  ) as Draft["triggers"];

  const stages = s.interventionPolicy.progressiveDiscount?.stages ?? {
    initial_coupon: 5,
    exit_intent: 7,
    abandoned_cart: 10,
    payment_nudge: 5,
  };

  return {
    conversion: s.conversion ?? {},
    mode: s.mode,
    openWidgetOnTrigger: s.widgetBehavior.openWidgetOnTrigger,
    startMinimized: s.widgetBehavior.startMinimized,
    position: s.widgetBehavior.position,
    initialDelaySeconds: s.widgetBehavior.initialDelaySeconds ?? DEFAULT_DRAFT.initialDelaySeconds,
    minimumAbandonmentScore: s.interventionPolicy.minimumAbandonmentScore ?? DEFAULT_DRAFT.minimumAbandonmentScore,
    cooldownSeconds: s.interventionPolicy.cooldownSeconds ?? DEFAULT_DRAFT.cooldownSeconds,
    idleSeconds: s.interventionPolicy.idleSeconds ?? DEFAULT_DRAFT.idleSeconds,
    assistance: { ...DEFAULT_DRAFT.assistance, ...s.interventionPolicy.assistance },
    maxInterventionsPerSession: s.interventionPolicy.maxInterventionsPerSession ?? DEFAULT_DRAFT.maxInterventionsPerSession,
    triggers,
    suppressAfterOfferAccepted: s.suppressionRules.suppressAfterOfferAccepted,
    respectBuyerOptOut: s.suppressionRules.respectBuyerOptOut,
    minimumCartValue: s.suppressionRules.minimumCartValue ?? 0,
    progressiveDiscountEnabled: s.interventionPolicy.progressiveDiscount?.enabled ?? false,
    progressiveMaxPercent: s.interventionPolicy.progressiveDiscount?.maxProgressivePercent ?? 20,
    progressiveInitialCouponPercent: stages.initial_coupon,
    progressiveExitIntentPercent: stages.exit_intent,
    progressiveAbandonedCartPercent: stages.abandoned_cart,
    progressivePaymentNudgePercent: stages.payment_nudge,
    fabColor: s.widgetBehavior.fabColor ?? "#3b82f6",
    inviteText: s.widgetBehavior.inviteText ?? "Posso ajudar?",
    showCartBadge: s.widgetBehavior.showCartBadge !== false,
    checkoutReturnUrl: (s.widgetBehavior as any).checkoutReturnUrl ?? "",
    advancedRules: (s as any).advancedRules ?? [],
  };
}

export function draftToPatch(d: Draft): CheckoutSettingsPatch {
  const stages = {
    initial_coupon: d.progressiveInitialCouponPercent,
    exit_intent: d.progressiveExitIntentPercent,
    abandoned_cart: d.progressiveAbandonedCartPercent,
    payment_nudge: d.progressivePaymentNudgePercent,
  };
  return {
    mode: d.mode,
    interventionPolicy: {
      minimumAbandonmentScore: d.minimumAbandonmentScore,
      cooldownSeconds: d.cooldownSeconds,
      idleSeconds: d.idleSeconds,
      assistance: d.assistance,
      maxInterventionsPerSession: d.maxInterventionsPerSession,
      progressiveDiscount: {
        enabled: d.progressiveDiscountEnabled,
        maxProgressivePercent: d.progressiveMaxPercent,
        stages,
      },
    },
    triggerRules: ALL_TRIGGERS.map((t) => ({
      trigger: t,
      enabled: d.triggers[t].enabled,
      priority: TRIGGER_FIXED_PRIORITIES[t],
      message: d.triggers[t].message || undefined,
      cooldownSeconds: d.triggers[t].cooldownSeconds || undefined,
      couponCode: d.triggers[t].couponCode || undefined,
    })),
    suppressionRules: {
      suppressAfterOfferAccepted: d.suppressAfterOfferAccepted,
      respectBuyerOptOut: d.respectBuyerOptOut,
      minimumCartValue: d.minimumCartValue,
    },
    widgetBehavior: {
      openWidgetOnTrigger: d.openWidgetOnTrigger,
      startMinimized: d.startMinimized,
      position: d.position,
      initialDelaySeconds: d.initialDelaySeconds,
      fabColor: d.fabColor,
      inviteText: d.inviteText,
      showCartBadge: d.showCartBadge,
      fabClickAction: "open_widget",
      fabRedirectUrl: "",
    },
    advancedRules: d.advancedRules,
  } as CheckoutSettingsPatch;
}

export function draftsEqual(a: Draft, b: Draft): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function draftChangesToPatch(draft: Draft, saved: CheckoutSettings): CheckoutSettingsPatch {
  const initial = settingsToDraft(saved);
  const patch = changedFields(draftToPatch(draft), draftToPatch(initial));
  // The API replaces this array. Keep every saved rule, including rules that
  // this version of the editor does not expose, and change only edited rules.
  delete patch.triggerRules;
  for (const channel of conversionChannels) {
    const value = draft.conversion[channel];
    if (value && JSON.stringify(value) !== JSON.stringify(initial.conversion[channel])) {
      patch.conversion = { ...patch.conversion, [channel]: value };
    }
  }
  const changed = ALL_TRIGGERS.filter(trigger =>
    JSON.stringify(draft.triggers[trigger]) !== JSON.stringify(initial.triggers[trigger]));
  if (changed.length) {
    const rules = saved.triggerRules.map(rule => ({ ...rule }));
    for (const trigger of changed) {
      const index = rules.findIndex(rule => rule.trigger === trigger);
      const value = draft.triggers[trigger];
      const rule = {
        ...(index >= 0 ? rules[index] : { trigger, priority: TRIGGER_FIXED_PRIORITIES[trigger] }),
        enabled: value.enabled,
        message: value.message || undefined,
        cooldownSeconds: value.cooldownSeconds,
        couponCode: value.couponCode || undefined,
      };
      if (index >= 0) rules[index] = rule; else rules.push(rule);
    }
    patch.triggerRules = rules;
  }
  return patch;
}
