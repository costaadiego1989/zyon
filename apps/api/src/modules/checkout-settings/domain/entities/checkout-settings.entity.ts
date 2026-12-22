import type {
  AdvancedRule,
  CheckoutSettings,
  CheckoutSettingsContext,
  CheckoutSettingsPatch,
  CheckoutTriggerName,
  CheckoutTriggerRule,
  ProgressiveDiscountMode,
  ProgressiveDiscountStage,
  RuleAction,
  RuleCondition
} from "@zyon/shared-types";
import { CheckoutSettingsValidationError } from "../checkout-settings.errors.js";
import { conversionChannels, conversionStrategies, conversionFeatures, type ConversionChannel, type ConversionPolicy, type ConversionSettings, DEFAULT_CHECKOUT_ASSISTANCE } from "@zyon/shared-types";

import { idlePolicyFor, validateIdlePolicy, validateIdleSeconds } from "../idle-policy.js";

const ALLOWED_TRIGGERS: CheckoutTriggerName[] = [
  "shipping_objection_detected",
  "coupon_field_clicked",
  "payment_failed",
  "exit_intent_detected",
  "idle_30_seconds",
  "checkout_abandoned"
];

const COMMERCIAL_KEYS = [
  "discount",
  "freeShipping",
  "margin",
  "offer",
  "shippingSubsidy",
  "deliveryPromise",
  "stockPromise",
  "paymentStatus"
];

const PROGRESSIVE_STAGES: ProgressiveDiscountStage[] = [
  "initial_coupon",
  "exit_intent",
  "abandoned_cart",
  "payment_nudge"
];

const DEFAULT_PROGRESSIVE_DISCOUNT = {
  enabled: false,
  stages: {
    initial_coupon: 5,
    exit_intent: 5,
    abandoned_cart: 10,
    payment_nudge: 15
  }
};

const SUPPORTED_ADVANCED_RULE_ACTIONS = new Set([
  "offer_discount",
  "offer_free_shipping",
  "offer_coupon",
  "show_message",
  "suggest_product",
  "offer_installments",
  "do_nothing",
]);

export function getConversionPolicy(settings: Pick<CheckoutSettings, "conversion">, channel: ConversionChannel): ConversionPolicy {
  const saved = settings.conversion?.[channel];
  return saved ? structuredClone(saved) : {
    intelligent: false,
    strategy: "savings",
    features: Object.fromEntries(conversionFeatures.map(key => [key, false])) as ConversionPolicy["features"],
  };
}

export function validConversion(value: unknown): value is ConversionSettings {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  return Object.entries(value).every(([channel, policy]) =>
    conversionChannels.includes(channel as ConversionChannel) &&
    policy && typeof policy === "object" && Object.keys(policy).length === 3 &&
    typeof policy.intelligent === "boolean" && conversionStrategies.includes(policy.strategy) &&
    policy.features && typeof policy.features === "object" &&
    Object.keys(policy.features).length === conversionFeatures.length &&
    conversionFeatures.every(key => typeof policy.features[key] === "boolean")
  );
}

export class CheckoutSettingsEntity {
  private constructor(private readonly props: CheckoutSettings) {
    this.validate();
  }

  static createDefault(input: { merchantId: string; now?: Date }): CheckoutSettingsEntity {
    const now = (input.now ?? new Date()).toISOString();
    return new CheckoutSettingsEntity({
      merchantId: input.merchantId,
      mode: "silent_until_trigger",
      widgetBehavior: {
        openWidgetOnTrigger: true,
        startMinimized: true,
        position: "bottom_right",
        initialDelaySeconds: 0,
        presentationMode: "fab",
        showCartBadge: true,
        inviteText: "Posso ajudar?",
        fabClickAction: "open_widget",
        fabRedirectUrl: "",
        cartPresentationMode: "floating"
      },
      interventionPolicy: {
        idleSeconds: 180,
        assistance: { ...DEFAULT_CHECKOUT_ASSISTANCE },
        minimumAbandonmentScore: 0.7,
        cooldownSeconds: 120,
        maxInterventionsPerSession: 3,
        progressiveDiscount: DEFAULT_PROGRESSIVE_DISCOUNT
      },
      triggerRules: [
        { trigger: "shipping_objection_detected", enabled: true, priority: 100 },
        { trigger: "coupon_field_clicked", enabled: true, priority: 80 },
        { trigger: "idle_30_seconds", enabled: true, priority: 60 },
        { trigger: "payment_failed", enabled: true, priority: 90 },
        { trigger: "exit_intent_detected", enabled: true, priority: 70 },
        // This terminal signal launches the asynchronous recovery flow after
        // its quiet period; it does not open an additional checkout prompt.
        { trigger: "checkout_abandoned", enabled: true, priority: 95 }
      ],
      suppressionRules: {
        suppressedSteps: [],
        blockedRegions: [],
        minimumCartValue: 0,
        suppressAfterOfferAccepted: true,
        respectBuyerOptOut: true
      },
      handoff: {
        enabled: true,
        message: "I can call a store specialist if you prefer.",
        channels: ["chat", "email"]
      },
      advancedRules: [],
      createdAt: now,
      updatedAt: now
    });
  }

  static rehydrate(settings: CheckoutSettings): CheckoutSettingsEntity {
    return new CheckoutSettingsEntity(settings);
  }

  update(patch: CheckoutSettingsPatch, now = new Date()): CheckoutSettingsEntity {
    assertNoCommercialKeys(patch);
    if (patch.conversion !== undefined && !validConversion(patch.conversion)) {
      throw new CheckoutSettingsValidationError("conversion_invalid");
    }
    return new CheckoutSettingsEntity({
      ...this.props,
      ...(patch.conversion && { conversion: structuredClone({ ...this.props.conversion, ...patch.conversion }) }),
      mode: patch.mode ?? this.props.mode,
      widgetBehavior: { ...this.props.widgetBehavior, ...patch.widgetBehavior },
      interventionPolicy: mergeInterventionPolicy(this.props.interventionPolicy, patch.interventionPolicy, patch.idlePolicy),
      triggerRules: patch.triggerRules ? [...patch.triggerRules] : this.props.triggerRules,
      suppressionRules: {
        ...this.props.suppressionRules,
        ...patch.suppressionRules,
        suppressedSteps: patch.suppressionRules?.suppressedSteps ?? this.props.suppressionRules.suppressedSteps,
        blockedRegions: patch.suppressionRules?.blockedRegions ?? this.props.suppressionRules.blockedRegions
      },
      handoff: {
        ...this.props.handoff,
        ...patch.handoff,
        channels: patch.handoff?.channels ?? this.props.handoff.channels
      },
      advancedRules: patch.advancedRules ?? this.props.advancedRules,
      updatedAt: now.toISOString()
    });
  }

  toContext(): CheckoutSettingsContext {
    return {
      merchant_id: this.props.merchantId,
      checkout_settings: {
        mode: this.props.mode,
        open_widget_on_trigger: this.props.widgetBehavior.openWidgetOnTrigger,
        position: this.props.widgetBehavior.position,
        fab_color: this.props.widgetBehavior.fabColor,
        invite_text: this.props.widgetBehavior.inviteText,
        presentation_mode: this.props.widgetBehavior.presentationMode,
        start_minimized: this.props.widgetBehavior.startMinimized,
        initial_delay_seconds: this.props.widgetBehavior.initialDelaySeconds,
        show_cart_badge: this.props.widgetBehavior.showCartBadge,
        fab_click_action: this.props.widgetBehavior.fabClickAction,
        fab_redirect_url: this.props.widgetBehavior.fabRedirectUrl,
        minimum_abandonment_score: this.props.interventionPolicy.minimumAbandonmentScore,
        cooldown_seconds: this.props.interventionPolicy.cooldownSeconds,
        max_interventions_per_session: this.props.interventionPolicy.maxInterventionsPerSession,
        enabled_triggers: this.enabledTriggers(),
        handoff_enabled: this.props.handoff.enabled,
        handoff_message: this.props.handoff.message,
        handoff_channels: this.props.handoff.channels,
        progressive_discount: this.props.interventionPolicy.progressiveDiscount,
        suppressed_steps: this.props.suppressionRules.suppressedSteps,
        blocked_regions: this.props.suppressionRules.blockedRegions
      },
      merchant_rules: this.props.advancedRules
        .filter(r => r.enabled)
        .sort((a, b) => a.priority - b.priority)
        .map(r => this.ruleToInstruction(r)),
      operational_constraints: [
        "Do not open the widget more than the configured max interventions per session.",
        "Respect the configured cooldown before another intervention.",
        "Do not mention offers unless authorized by deterministic modules."
      ]
    };
  }

  snapshot(): CheckoutSettings {
    return {
      ...this.props,
      ...(this.props.conversion && { conversion: structuredClone(this.props.conversion) }),
      widgetBehavior: { ...this.props.widgetBehavior },
      interventionPolicy: { ...this.props.interventionPolicy,
        ...(this.props.interventionPolicy.idlePolicies
          ? { idlePolicies: structuredClone(this.props.interventionPolicy.idlePolicies) } : {}),
        ...(this.props.interventionPolicy.assistance ? { assistance: { ...this.props.interventionPolicy.assistance } } : {}) },
      triggerRules: this.props.triggerRules.map((rule) => ({ ...rule })),
      suppressionRules: {
        ...this.props.suppressionRules,
        suppressedSteps: [...this.props.suppressionRules.suppressedSteps],
        blockedRegions: [...this.props.suppressionRules.blockedRegions]
      },
      handoff: {
        ...this.props.handoff,
        channels: [...this.props.handoff.channels]
      },
      advancedRules: this.props.advancedRules.map(r => ({ ...r, conditions: [...r.conditions], action: { ...r.action, params: { ...r.action.params } } }))
    };
  }

  private enabledTriggers(): CheckoutTriggerName[] {
    const enabled = this.props.triggerRules
      .filter((rule) => rule.enabled)
      .map((rule) => rule.trigger);

    // Existing merchants have persisted settings from before cart recovery
    // became a first-class checkout trigger. Treat an absent rule as the new
    // safe default, while an explicit disabled rule remains an opt-out.
    const abandonmentConfigured = this.props.triggerRules
      .some((rule) => rule.trigger === "checkout_abandoned");
    if (!abandonmentConfigured) enabled.push("checkout_abandoned");
    return enabled;
  }

  private validate(): void {
    if (!this.props.merchantId) throw new CheckoutSettingsValidationError("merchant_id_required");
    const idleSeconds = this.props.interventionPolicy.idleSeconds;
    const assistance = this.props.interventionPolicy.assistance;
    if (assistance && Object.entries(assistance).some(([key, value]) =>
      !Object.prototype.hasOwnProperty.call(DEFAULT_CHECKOUT_ASSISTANCE, key) || typeof value !== "boolean")) {
      throw new CheckoutSettingsValidationError("checkout_assistance_invalid");
    }
    if (idleSeconds !== undefined) validateIdleSeconds(idleSeconds);
    if (this.props.interventionPolicy.cooldownSeconds < 30) throw new CheckoutSettingsValidationError("cooldown_too_low");
    if (this.props.interventionPolicy.maxInterventionsPerSession < 1) throw new CheckoutSettingsValidationError("max_interventions_too_low");
    if (this.props.interventionPolicy.maxInterventionsPerSession > 10) throw new CheckoutSettingsValidationError("max_interventions_too_high");
    if (
      this.props.interventionPolicy.minimumAbandonmentScore < 0 ||
      this.props.interventionPolicy.minimumAbandonmentScore > 1
    ) {
      throw new CheckoutSettingsValidationError("minimum_abandonment_score_out_of_range");
    }
    validateProgressiveDiscount(this.props.interventionPolicy.progressiveDiscount);
    validateTriggers(this.props.triggerRules);

    if (!this.props.handoff.message || !this.props.handoff.message.trim()) {
      throw new CheckoutSettingsValidationError("handoff_message_required");
    }
    if (!this.props.handoff.channels || this.props.handoff.channels.length === 0) {
      throw new CheckoutSettingsValidationError("handoff_channels_required");
    }
    validateBlockedRegions(this.props.suppressionRules.blockedRegions);
    validateAdvancedRules(this.props.advancedRules);
  }

  private ruleToInstruction(rule: AdvancedRule): string {
    const conditions = rule.conditions.map(c => CheckoutSettingsEntity.conditionToText(c)).join(" E ");
    const action = CheckoutSettingsEntity.actionToText(rule.action);
    return `SE ${conditions} ENTÃO ${action}`;
  }

  private static conditionToText(c: RuleCondition): string {
    const fieldLabels: Record<string, string> = {
      cart_total: "carrinho",
      shipping_cost: "frete",
      product_in_cart: "carrinho contém",
      category_in_cart: "categoria",
      coupon_applied: "cupom aplicado",
      buyer_type: "comprador",
      payment_method: "pagamento",
      trigger_fired: "trigger",
      cart_item_count: "itens no carrinho",
    };
    const opLabels: Record<string, string> = {
      gt: ">", lt: "<", gte: ">=", lte: "<=", eq: "=", contains: "contém", is: "é",
    };
    return `${fieldLabels[c.field] ?? c.field} ${opLabels[c.operator] ?? c.operator} ${c.value}`;
  }

  private static actionToText(a: RuleAction): string {
    switch (a.type) {
      case "offer_discount": return `ofereça ${a.params.percent}% de desconto`;
      case "offer_free_shipping": return "ofereça frete grátis";
      case "suggest_product": return `sugira o produto ${a.params.productName}`;
      case "show_message": return `diga: "${a.params.text}"`;
      case "offer_installments": return `ofereça ${a.params.maxInstallments}x sem juros`;
      case "do_nothing": return "não intervenha";
      case "offer_coupon": return `ofereça o cupom ${a.params.code}`;
      default: return "aja conforme melhor conveniência";
    }
  }
}

function validateTriggers(rules: CheckoutTriggerRule[]): void {
  const seen = new Set<string>();
  let hasEnabled = false;
  for (const rule of rules) {
    if (!ALLOWED_TRIGGERS.includes(rule.trigger)) throw new CheckoutSettingsValidationError("unknown_checkout_trigger");
    if (seen.has(rule.trigger)) throw new CheckoutSettingsValidationError("duplicate_checkout_trigger");
    if (rule.priority < 0 || rule.priority > 100) throw new CheckoutSettingsValidationError("trigger_priority_out_of_range");
    if (rule.enabled) hasEnabled = true;
    seen.add(rule.trigger);
  }
  if (!hasEnabled) throw new CheckoutSettingsValidationError("at_least_one_trigger_must_be_enabled");
}

function mergeInterventionPolicy(
  current: CheckoutSettings["interventionPolicy"],
  patch: CheckoutSettingsPatch["interventionPolicy"],
  idle?: CheckoutSettingsPatch["idlePolicy"],
): CheckoutSettings["interventionPolicy"] {
  const progressivePatch = patch?.progressiveDiscount;
  if (patch && "idlePolicies" in patch) throw new CheckoutSettingsValidationError("idle_policy_patch_required");
  if (idle) {
    if (idle.channel !== "storefront" && idle.channel !== "whatsapp") {
      throw new CheckoutSettingsValidationError("idle_channel_invalid");
    }
    const { revision } = idlePolicyFor(current, idle.channel);
    if (idle.expectedRevision !== revision) throw new CheckoutSettingsValidationError("idle_revision_conflict");
    current = {
      ...current,
      idlePolicies: {
        ...current.idlePolicies,
        [idle.channel]: { ...validateIdlePolicy(idle), revision: revision + 1 },
      },
    };
  }
  return {
    ...current,
    ...Object.fromEntries(Object.entries(patch ?? {}).filter(([, value]) => value !== undefined)),
    assistance: patch?.assistance
      ? { ...DEFAULT_CHECKOUT_ASSISTANCE, ...current.assistance,
          ...Object.fromEntries(Object.entries(patch.assistance).filter(([, value]) => value !== undefined)) }
      : current.assistance,
    progressiveDiscount: progressivePatch
      ? {
          enabled: progressivePatch.enabled ?? current.progressiveDiscount?.enabled ?? false,
          mode: progressivePatch.mode ?? current.progressiveDiscount?.mode,
          maxProgressivePercent: progressivePatch.maxProgressivePercent ?? current.progressiveDiscount?.maxProgressivePercent,
          stages: {
            ...DEFAULT_PROGRESSIVE_DISCOUNT.stages,
            ...current.progressiveDiscount?.stages,
            ...progressivePatch.stages
          }
        }
      : current.progressiveDiscount
  };
}

function validateProgressiveDiscount(policy: CheckoutSettings["interventionPolicy"]["progressiveDiscount"]): void {
  if (!policy) return;
  for (const stage of PROGRESSIVE_STAGES) {
    const value = policy.stages?.[stage];
    if (typeof value !== "number" || value < 0 || value > 100) {
      throw new CheckoutSettingsValidationError("progressive_discount_percent_out_of_range");
    }
  }
  if (policy.mode && !["progressive_only", "coupon_only", "both"].includes(policy.mode)) {
    throw new CheckoutSettingsValidationError("progressive_discount_mode_invalid");
  }
  if (policy.maxProgressivePercent !== undefined && (typeof policy.maxProgressivePercent !== "number" || policy.maxProgressivePercent < 0 || policy.maxProgressivePercent > 100)) {
    throw new CheckoutSettingsValidationError("progressive_discount_max_percent_out_of_range");
  }
}

function assertNoCommercialKeys(value: unknown, path: string[] = []): void {
  if (!value || typeof value !== "object") return;
  for (const [key, nested] of Object.entries(value)) {
    const nextPath = [...path, key];
    if (nextPath.join(".") === "interventionPolicy.progressiveDiscount") {
      continue;
    }
    if (nextPath.join(".") === "advancedRules") {
      continue;
    }
    if (nextPath.join(".") === "suppressionRules") {
      continue;
    }
    if (COMMERCIAL_KEYS.some((commercialKey) => key.toLowerCase().includes(commercialKey.toLowerCase()))) {
      throw new CheckoutSettingsValidationError("checkout_settings_cannot_authorize_commercial_terms");
    }
    assertNoCommercialKeys(nested, nextPath);
  }
}

const ISO_3166_ALPHA2 = /^[A-Z]{2}$/;

function validateBlockedRegions(regions: string[]): void {
  for (const region of regions) {
    if (!ISO_3166_ALPHA2.test(region)) {
      throw new CheckoutSettingsValidationError("invalid_blocked_region_code");
    }
  }
}

function validateAdvancedRules(rules: AdvancedRule[]): void {
  if (rules.length > 20) {
    throw new CheckoutSettingsValidationError("advanced_rules_max_exceeded");
  }
  for (const rule of rules) {
    if (!rule.name || !rule.name.trim()) {
      throw new CheckoutSettingsValidationError("advanced_rule_name_required");
    }
    if (!rule.conditions || rule.conditions.length === 0) {
      throw new CheckoutSettingsValidationError("advanced_rule_conditions_required");
    }
    if (!rule.action) {
      throw new CheckoutSettingsValidationError("advanced_rule_action_required");
    }
    if (!SUPPORTED_ADVANCED_RULE_ACTIONS.has(rule.action.type)) {
      throw new CheckoutSettingsValidationError("advanced_rule_action_unsupported");
    }
    if (rule.action.type === "offer_discount") {
      const percent = rule.action.params.percent;
      if (
        typeof percent !== "number" ||
        Number.isNaN(percent) ||
        percent < 0 ||
        percent > 100
      ) {
        throw new CheckoutSettingsValidationError("advanced_rule_percent_out_of_range");
      }
      const cap = rule.action.params.maxDiscountReais;
      if (
        cap !== undefined &&
        (typeof cap !== "number" || Number.isNaN(cap) || cap < 0)
      ) {
        throw new CheckoutSettingsValidationError("advanced_rule_max_discount_reais_invalid");
      }
    }
  }
}
