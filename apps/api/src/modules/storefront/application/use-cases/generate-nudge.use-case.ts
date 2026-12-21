import { Injectable, Inject, Optional, Logger, BadRequestException, ConflictException } from "@nestjs/common";
import type { PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { PRISMA_CLIENT } from "../../../../shared/persistence/persistence.module.js";
import { STOREFRONT_CONVERSATION_PORT, type StorefrontConversationPort, type NudgeTrigger } from "../../domain/ports/conversation.port.js";
import { COUPON_REPOSITORY, type CouponRepository } from "../../../coupons/domain/ports/coupon-repository.port.js";
import { MERCHANT_REPOSITORY, type MerchantRepository } from "../../../merchant/domain/ports/merchant-repository.port.js";
import { generateNudgeInputSchema, nudgeCopyInputSchema, nudgePublicOutputSchema, reviewedNudgeCopySchema, nudgeOfferSuffix } from "../../domain/contracts/storefront-copy.schemas.js";
import { resolveIdleStyle } from "../../domain/idle-policy.js";
import type { CheckoutInterventionPolicy, IdleChannel } from "@zyon/shared-types";
import { MERCHANT_AGENT_RULE_READER, type MerchantAgentRuleReaderPort } from "../../../agent-rules/domain/ports/merchant-agent-rule-reader.port.js";
import { idlePolicyFor, validateIdlePolicy } from "../../../checkout-settings/domain/idle-policy.js";
import { idleFallback, safeCopyFallback } from "../../domain/services/storefront-copy-policy.js";
import { NOOP_STOREFRONT_USE_CASE_OBSERVATION, STOREFRONT_USE_CASE_OBSERVATION, type StorefrontUseCaseObservation,
  type StorefrontObservationBoundary } from "../../domain/ports/storefront-use-case-observation.port.js";

export interface GenerateNudgeInput {
  merchant_id: string;
  trigger: NudgeTrigger;
  stage?: "cart" | "browsing";
  fallback: string;
}

export interface IdleNudgeInput {
  merchantId: string;
  channel: IdleChannel;
  stage: "cart" | "browsing";
  expectedRevision: number;
}

export interface GenerateNudgeOutput {
  message: string;
}

@Injectable()
export class GenerateNudgeUseCase {
  private readonly logger = new Logger(GenerateNudgeUseCase.name);

  constructor(
    @Inject(STOREFRONT_CONVERSATION_PORT) private readonly conversation: StorefrontConversationPort,
    @Inject(PRISMA_CLIENT) private readonly prisma: PrismaClient,
    @Optional() @Inject(COUPON_REPOSITORY) private readonly coupons?: CouponRepository,
    @Optional() @Inject(MERCHANT_REPOSITORY) private readonly merchants?: MerchantRepository,
    @Optional() @Inject(STOREFRONT_USE_CASE_OBSERVATION) private readonly observation: StorefrontUseCaseObservation = NOOP_STOREFRONT_USE_CASE_OBSERVATION,
    @Optional() @Inject(MERCHANT_AGENT_RULE_READER) private readonly agentRules?: MerchantAgentRuleReaderPort,
  ) {}

  async execute(input: GenerateNudgeInput, scope?: {
    sessionId: string; expectedRevision: number; fallbackOnly: boolean; admit: () => Promise<void>;
  }): Promise<GenerateNudgeOutput> {
    if (scope) {
      const merchantId = input.merchant_id;
      const read = () => this.storefrontIdleState(merchantId, scope.sessionId, scope.expectedRevision);
      const state = await read();
      const { stage, revision, mode } = state;
      if (scope.fallbackOnly) {
        const result = { message: idleFallback(stage), stage, revision };
        return result;
      }
      if (mode !== "fixed") await scope.admit();
      const result = await this.executeIdle({ merchantId, channel: "storefront", stage, expectedRevision: revision });
      const current = await read();
      if (current.stage !== stage || current.cartVersion !== state.cartVersion || current.settingsVersion !== state.settingsVersion) {
        throw new ConflictException("idle_context_changed");
      }
      return result;
    }
    return this.observation.turn(() => this.executeTurn(input));
  }

  private async storefrontIdleState(merchantId: string, sessionId: string, expectedRevision: number) {
    const settings = await this.prisma.checkoutSetting.findUnique({ where: { merchantId },
      select: { mode: true, triggerRules: true, interventionPolicy: true, updatedAt: true } });
    const policy = idlePolicyFor((settings?.interventionPolicy ?? {}) as unknown as CheckoutInterventionPolicy, "storefront");
    if (policy.revision !== expectedRevision) throw new ConflictException("idle_revision_conflict");
    if (settings && (settings.mode === "manual_only" || !Array.isArray(settings.triggerRules) ||
      !settings.triggerRules.some(rule => rule && typeof rule === "object" && !Array.isArray(rule)
        && rule.trigger === "idle_30_seconds" && rule.enabled === true))) {
      throw new ConflictException("idle_suppressed");
    }
    const cart = await this.prisma.storefrontCart.findUnique({
      where: { merchantId_sessionId: { merchantId, sessionId } }, select: { items: true, updatedAt: true, expiresAt: true },
    });
    const checkouts = await this.prisma.checkoutSession.findMany({ where: { merchantId, OR: [
      { conversationId: sessionId }, { cart: { path: ["cart_ref"], equals: sessionId } },
    ] }, select: { sessionId: true } });
    const related = { merchantId, sessionId: { in: [sessionId, ...checkouts.map(row => row.sessionId)] } };
    if (await this.prisma.supportTicket.findFirst({ where: { ...related, status: { in: ["open", "in_progress"] } }, select: { id: true } }) ||
        await this.prisma.completedOrder.findFirst({ where: related, select: { id: true } }) ||
        await this.prisma.paymentIntent.findFirst({ where: { ...related, status: "approved" }, select: { id: true } })) {
      throw new ConflictException("idle_suppressed");
    }
    const hasCart = cart && cart.expiresAt.getTime() > Date.now() && Array.isArray(cart.items) &&
      cart.items.some(item => item && typeof item === "object" && !Array.isArray(item) &&
        typeof item.quantity === "number" && item.quantity > 0);
    return { stage: hasCart ? "cart" : "browsing", revision: policy.revision, mode: policy.mode,
      cartVersion: cart?.updatedAt.getTime(), settingsVersion: settings?.updatedAt.getTime() } as const;
  }

  /** The authenticated caller owns the session and derives its current stage. */
  async executeIdle(input: IdleNudgeInput) {
    const { merchantId, channel, stage } = input;
    const { policy, style } = await this.idleContext(input);
    let message: string;
    if (policy.mode === "fixed") {
      message = policy.text;
    } else if (policy.mode === "legacy" && channel === "whatsapp") {
      message = stage === "cart"
        ? "Quer ajuda para conferir os itens do carrinho ou tirar uma dúvida antes de finalizar?"
        : "Posso ajudar a encontrar um produto ou esclarecer alguma dúvida?";
    } else {
      const turn = { merchant_id: merchantId, trigger: "idle_30_seconds", stage, fallback: idleFallback(stage) } as const;
      const idle = policy.mode === "ai" ? { channel, style } : undefined;
      const result = await this.observation.turn(() => this.executeTurn(turn, idle));
      message = result.message;
    }
    const current = await this.idleContext(input);
    if (current.policy.mode !== policy.mode || current.style.agentTone !== style.agentTone) {
      throw new ConflictException("idle_revision_conflict");
    }
    return { message, revision: policy.revision, stage };
  }

  private async idleContext({ merchantId, channel, expectedRevision }: IdleNudgeInput) {
    const settings = await this.prisma.checkoutSetting.findUnique({ where: { merchantId }, select: { interventionPolicy: true } });
    const policy = idlePolicyFor((settings?.interventionPolicy ?? {}) as unknown as CheckoutInterventionPolicy, channel);
    if (policy.revision !== expectedRevision || (policy.mode !== "legacy" && !(policy.revision > 0))) {
      throw new ConflictException("idle_revision_conflict");
    }
    if (policy.mode !== "legacy") validateIdlePolicy(policy);
    const agent = policy.mode === "ai" && policy.tone === "inherit" ? await this.agentRules?.findForMerchant(merchantId) : undefined;
    const style = resolveIdleStyle(policy, agent?.identity as { tone?: unknown; persona?: unknown } | undefined);
    return { policy, style };
  }

  private async executeTurn(input: GenerateNudgeInput,
    idle?: { channel: IdleChannel; style: ReturnType<typeof resolveIdleStyle> }): Promise<GenerateNudgeOutput> {
    const parsed = await this.validate("input", () => generateNudgeInputSchema.safeParse(input), "invalid_input");
    if (!parsed.success) throw new BadRequestException("invalid_storefront_nudge_input");
    input = parsed.data;
    const fallback = await this.observation.operation("validation", "fallback", async () => {
      const safe = idle ? idleFallback(input.stage) : safeCopyFallback(input.fallback);
      if (safe !== input.fallback) this.observation.decision("fallback", "fallback", "safety_rejected");
      return safe;
    });
    const experimentSystemPrompt = idle ? undefined : await this.resolveExperimentPrompt(input.merchant_id);
    const identity = idle || experimentSystemPrompt ? undefined : await this.resolveIdentity(input.merchant_id);
    const availableOffers = idle ? [] : await this.resolveAvailableOffers(input.merchant_id);

    const context = await this.validate("context", () => nudgeCopyInputSchema.safeParse({
      reviewRequestId: randomUUID(),
      merchantId: input.merchant_id,
      trigger: input.trigger,
      stage: input.stage,
      ...(idle ? { idleChannel: idle.channel, ...idle.style } : resolveIdleStyle(undefined, identity, experimentSystemPrompt)),
      availableOffers,
      fallback,
    }), "invalid_context", "fallback");
    if (!context.success) {
      this.logger.warn({ event: "storefront_nudge_contract_invalid", stage: "context", schemaVersion: 1 });
      return this.publicResponse(fallback);
    }
    const trustedOffers = [...context.data.availableOffers];
    const reviewRequestId = context.data.reviewRequestId;
    let boundary: StorefrontObservationBoundary = "generation";
    try {
      const generated = await this.observation.operation("generation", "generation", () => this.conversation.generateNudge(context.data));
      boundary = "output";
      const message = await this.observation.operation("validation", "output", async () => {
        const receipt = reviewedNudgeCopySchema.safeParse(generated);
        const valid = receipt.success && receipt.data.merchantId === input.merchant_id && receipt.data.requestId === reviewRequestId
          && (receipt.data.offerIndex === null || trustedOffers[receipt.data.offerIndex] !== undefined)
          ? receipt.data.message + (receipt.data.offerIndex === null ? "" : nudgeOfferSuffix(trustedOffers[receipt.data.offerIndex])) : undefined;
        if (valid === undefined) this.observation.decision("output", "fallback", "invalid_output");
        return valid ?? fallback;
      });
      boundary = "response";
      return await this.publicResponse(message);
    } catch {
      this.observation.decision(boundary, "fallback", "exception");
      this.logger.warn({ event: "storefront_nudge_generation_failed", schemaVersion: 1 });
      return this.publicResponse(fallback);
    }
  }

  private validate<T extends { success: boolean }>(boundary: StorefrontObservationBoundary, parse: () => T,
    reason: "invalid_input" | "invalid_context" | "invalid_output", outcome: "rejected" | "fallback" = "rejected"): Promise<T> {
    return this.observation.operation("validation", boundary, async () => {
      const parsed = parse();
      if (!parsed.success) this.observation.decision(boundary, outcome, reason);
      return parsed;
    });
  }

  private async publicResponse(message: string): Promise<GenerateNudgeOutput> {
    const response = await this.validate("response", () => nudgePublicOutputSchema.safeParse({ message }), "invalid_output");
    if (!response.success) throw response.error;
    return response.data;
  }

  private async resolveAvailableOffers(merchantId: string): Promise<string[]> {
    const offers: string[] = [];

    const maxDiscountPercent = await this.resolveMaxDiscount(merchantId);
    const progressive = await this.resolveProgressive(merchantId);

    const progressiveActive = progressive.enabled && progressive.maxPercent > 0;
    const cappedProgressive = Math.min(progressive.maxPercent, maxDiscountPercent);
    const couponsAllowed = !progressiveActive || progressive.mode === "coupon_only" || progressive.mode === "both";
    const progressiveAllowed = progressiveActive && progressive.mode !== "coupon_only";

    if (progressiveAllowed && cappedProgressive > 0) {
      offers.push(`desconto progressivo de até ${cappedProgressive}% ao concluir a compra`);
    }

    if (couponsAllowed && this.coupons) {
      try {
        const now = Date.now();
        const coupons = await this.coupons.findAllByMerchant(merchantId);
        for (const c of coupons) {
          const s = c.snapshot();
          if (s.strategy_incentive_execution_id != null) continue;
          if (s.status !== "active") continue;
          if (s.starts_at && new Date(s.starts_at).getTime() > now) continue;
          if (s.ends_at && new Date(s.ends_at).getTime() < now) continue;
          if (s.max_usages !== null && s.usages_count >= s.max_usages) continue;
          offers.push(this.describeCoupon(s));
        }
      } catch {
        this.logger.warn({ event: "storefront_nudge_lookup_failed", source: "coupons" });
      }
    }

    if (this.merchants) {
      try {
        const rules = await this.merchants.getRules(merchantId);
        if (rules?.allowFreeShipping) {
          const min = Number(rules.freeShippingMinCartValue ?? 0);
          offers.push(min > 0 ? `frete grátis em compras acima de R$${min.toFixed(0)}` : "frete grátis");
        }
      } catch {
        this.logger.warn({ event: "storefront_nudge_lookup_failed", source: "rules" });
      }
    }

    return offers;
  }

  private async resolveProgressive(merchantId: string): Promise<{ enabled: boolean; maxPercent: number; mode: string }> {
    try {
      const setting = await this.prisma.checkoutSetting.findUnique({
        where: { merchantId },
        select: { interventionPolicy: true },
      });
      const pd = (setting?.interventionPolicy as { progressiveDiscount?: { enabled?: boolean; maxProgressivePercent?: number; mode?: string } } | null)?.progressiveDiscount;
      return {
        enabled: Boolean(pd?.enabled),
        maxPercent: pd?.maxProgressivePercent ?? 0,
        mode: pd?.mode ?? "progressive_only",
      };
    } catch {
      return { enabled: false, maxPercent: 0, mode: "progressive_only" };
    }
  }

  private async resolveMaxDiscount(merchantId: string): Promise<number> {
    if (!this.merchants) return 100;
    try {
      const rules = await this.merchants.getRules(merchantId);
      const max = Number(rules?.maxDiscountPercent ?? 0);
      return max > 0 ? max : 100;
    } catch {
      return 100;
    }
  }

  private describeCoupon(s: { code: string; discount_type: string; discount_value: number; min_cart_total: number | null }): string {
    const min = s.min_cart_total && s.min_cart_total > 0 ? ` (em compras acima de R$${s.min_cart_total.toFixed(0)})` : "";
    switch (s.discount_type) {
      case "percent":
        return `cupom ${s.code} com ${s.discount_value}% de desconto${min}`;
      case "fixed":
        return `cupom ${s.code} com R$${s.discount_value.toFixed(0)} de desconto${min}`;
      case "shipping_free":
        return `cupom ${s.code} de frete grátis${min}`;
      case "shipping_percent":
        return `cupom ${s.code} com ${s.discount_value}% de desconto no frete${min}`;
      case "shipping_fixed":
        return `cupom ${s.code} com R$${s.discount_value.toFixed(0)} de desconto no frete${min}`;
      default:
        return `cupom ${s.code}`;
    }
  }

  private async resolveExperimentPrompt(merchantId: string): Promise<string | undefined> {
    try {
      const running = await this.prisma.promptExperiment.findFirst({
        where: { merchantId, status: "running" },
        include: { variants: true },
      });
      if (!running || running.variants.length === 0) return undefined;
      const total = running.variants.reduce((sum, v) => sum + v.weight, 0);
      let target = Math.floor(Math.random() * total);
      for (const variant of running.variants) {
        target -= variant.weight;
        if (target < 0) return variant.systemPrompt;
      }
      return running.variants[0].systemPrompt;
    } catch {
      return undefined;
    }
  }

  private async resolveIdentity(merchantId: string) {
    try {
      const rule = await this.prisma.agentRule.findFirst({ where: { merchantId }, select: { identity: true } });
      return rule?.identity as { tone?: unknown; persona?: unknown } | null;
    } catch {
      return undefined;
    }
  }
}
