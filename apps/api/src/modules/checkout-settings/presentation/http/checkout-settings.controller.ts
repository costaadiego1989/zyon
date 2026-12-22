import { validConversion } from '../../domain/entities/checkout-settings.entity.js';
import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  Inject,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
  ValidationPipe,
} from "@nestjs/common";
import type { PrismaClient } from "@prisma/client";
import {
  ApiBearerAuth,
  ApiCookieAuth,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from "@nestjs/swagger";
import type { CheckoutSettings, CheckoutSettingsPatch } from "@zyon/shared-types";
import type { Response } from "express";
import { currentTenantPrincipal } from "../../../../shared/auth/tenant-principal.js";
import { EntityTagService } from "../../../../shared/http/entity-tag.service.js";
import { Idempotent } from "../../../../shared/http/idempotency/idempotent.decorator.js";
import { PublicRoute } from "../../../../shared/tenant/tenant.guard.js";
import { PRISMA_CLIENT } from "../../../../shared/persistence/persistence.module.js";
import {
  AGENT_RULES_REPOSITORY, type AgentRulesRepository,
} from "../../../agent-rules/domain/ports/agent-rules-repository.port.js";
import { idlePolicyFor } from "../../domain/idle-policy.js";
import { RequireTenantAccess } from "../../../integrations/presentation/http/tenant-access.decorator.js";
import { TenantAccessGuard } from "../../../integrations/presentation/http/tenant-access.guard.js";
import { TenantCredentialGuard } from "../../../integrations/presentation/http/tenant-credential.guard.js";
import {
  GetCheckoutSettingsContextUseCase,
  GetCheckoutSettingsUseCase,
  ResetCheckoutSettingsUseCase,
  UpdateCheckoutSettingsUseCase
} from "../../application/checkout-settings.use-cases.js";
import { CheckoutSettingsEditorPatchDto, WidgetConfigDto } from "./checkout-settings.dto.js";

/**
 * Public controller for widget initialization.
 * No auth guards — the widget runs on the buyer's browser.
 */
@ApiTags("Checkout configuration")
@Controller("checkout-settings")
export class CheckoutSettingsPublicController {
  constructor(
    private readonly getSettings: GetCheckoutSettingsUseCase,
    @Inject(PRISMA_CLIENT) private readonly prisma: PrismaClient,
  ) {}

  @ApiOperation({
    summary: "Get widget config (public)",
    description:
      "Retrieve widget configuration for the storefront. Public endpoint (no auth required). Returns only widget-relevant settings for client-side initialization.",
  })
  @ApiQuery({
    name: "merchantId",
    description: "Merchant ID",
    required: true,
  })
  @ApiResponse({
    status: 200,
    description: "Widget configuration retrieved",
  })
  @Get("widget-config")
  @PublicRoute()
  async getWidgetConfig(
    @Query("merchantId") merchantId: unknown,
    @Query("channel") channel?: unknown,
  ): Promise<WidgetConfigDto> {
    if (typeof merchantId !== "string" || !merchantId.trim() || (channel !== undefined && channel !== "storefront")) {
      throw new BadRequestException("invalid_widget_scope");
    }
    const settings = await this.getSettings.execute(merchantId);
    const idle = idlePolicyFor(settings.interventionPolicy, "storefront");
    const enabled = settings.triggerRules.filter(rule => rule.enabled);
    const triggerMessages: NonNullable<WidgetConfigDto["triggerMessages"]> = {};
    for (const rule of enabled) {
      if (rule.trigger === "idle_30_seconds" && idle.mode !== "legacy") {
        if (idle.mode === "fixed") triggerMessages[rule.trigger] = { message: idle.text };
      } else if (rule.message) {
        triggerMessages[rule.trigger] = { message: rule.message, couponCode: rule.couponCode };
      }
    }
    const merchant = await this.prisma.merchant.findUnique({ where: { id: merchantId }, select: { budgetModeEnabled: true } });

    // Merchant hard cap on total discount (from merchant rules). The widget uses
    // this to decide when to hide the coupon field: once the accumulated discount
    // reaches the cap, no further coupon can apply. Default 10 if rules absent.
    let maxDiscountPercent = 10;
    try {
      const rule = await this.prisma.merchantRule.findUnique({
        where: { merchantId },
        select: { maxDiscountPercent: true },
      });
      if (rule?.maxDiscountPercent != null) {
        maxDiscountPercent = Number(rule.maxDiscountPercent);
      }
    } catch { /* keep default */ }

    return {
      mode: settings.mode,
      position: settings.widgetBehavior.position,
      fabColor: settings.widgetBehavior.fabColor,
      inviteText: settings.widgetBehavior.inviteText,
      presentationMode: settings.widgetBehavior.presentationMode,
      startMinimized: settings.widgetBehavior.startMinimized,
      initialDelaySeconds: settings.widgetBehavior.initialDelaySeconds,
      showCartBadge: settings.widgetBehavior.showCartBadge,
      fabClickAction: settings.widgetBehavior.fabClickAction,
      fabRedirectUrl: settings.widgetBehavior.fabRedirectUrl,
      cartPresentationMode: settings.widgetBehavior.cartPresentationMode ?? "floating",
      budgetModeEnabled: merchant?.budgetModeEnabled ?? false,
      openWidgetOnTrigger: settings.widgetBehavior.openWidgetOnTrigger,
      enabledTriggers: enabled.map(rule => rule.trigger),
      triggerMessages,
      idlePolicy: {
        mode: idle.mode,
        revision: idle.revision,
        ...(idle.mode === "fixed" && triggerMessages.idle_30_seconds ? { text: idle.text } : {}),
      },
      suppressedSteps: settings.suppressionRules.suppressedSteps,
      blockedRegions: settings.suppressionRules.blockedRegions,
      minimumCartValue: settings.suppressionRules.minimumCartValue,
      handoffEnabled: settings.handoff.enabled,
      handoffMessage: settings.handoff.message,
      handoffChannels: settings.handoff.channels,
      cooldownSeconds: settings.interventionPolicy.cooldownSeconds,
      maxInterventionsPerSession:
        settings.interventionPolicy.maxInterventionsPerSession,
      idleSeconds: settings.interventionPolicy.idleSeconds ?? 180,
      assistance: { pix: true, installments: true, unavailableProduct: true, humanHandoff: true,
        ...settings.interventionPolicy.assistance },
      progressiveDiscount: settings.interventionPolicy.progressiveDiscount
        ? {
            enabled: settings.interventionPolicy.progressiveDiscount.enabled,
            stages: settings.interventionPolicy.progressiveDiscount.stages,
            mode: (settings.interventionPolicy.progressiveDiscount as any).mode ?? "progressive_only",
            maxProgressivePercent: (settings.interventionPolicy.progressiveDiscount as any).maxProgressivePercent ?? 0,
          }
        : undefined,
      maxDiscountPercent,
    };
  }
}

@ApiTags("Checkout configuration")
@ApiBearerAuth("service_api_key")
@ApiCookieAuth("console_session")
@UseGuards(TenantCredentialGuard, TenantAccessGuard)
@Controller("checkout-settings")
export class CheckoutSettingsController {
  constructor(
    private readonly getSettings: GetCheckoutSettingsUseCase,
    private readonly updateSettings: UpdateCheckoutSettingsUseCase,
    private readonly resetSettings: ResetCheckoutSettingsUseCase,
    private readonly getContext: GetCheckoutSettingsContextUseCase,
    private readonly entityTags: EntityTagService,
    @Inject(AGENT_RULES_REPOSITORY) private readonly agentRules?: Pick<AgentRulesRepository, "getDefault">,
  ) {}

  private async currentSettings(merchantId: string) {
    const settings = await this.getSettings.execute(merchantId);
    const rule = await this.agentRules?.getDefault(merchantId);
    const identity = rule?.identity;
    const agent: { tone?: string; persona?: string } = {};
    if (identity && typeof identity === "object" && !Array.isArray(identity)) {
      if (typeof identity.tone === "string") agent.tone = identity.tone;
      if (typeof identity.persona === "string") agent.persona = identity.persona;
    }
    return editorSettings(settings, agent);
  }

  @ApiOperation({
    summary: "Get checkout settings",
    description:
      "Retrieve current checkout settings for the merchant. Returns an ETag header for optimistic concurrency on subsequent PUT. Settings include checkout mode (silent_until_trigger, proactive, manual_only), suppression rules, and trigger configuration.",
  })
  @ApiResponse({
    status: 200,
    description: "Checkout settings retrieved with ETag header",
  })
  @ApiResponse({
    status: 403,
    description: "Missing configuration:read scope",
  })
  @Get()
  @RequireTenantAccess({ serviceScopes: ["configuration:read"] })
  async get(
    @Req() request: unknown,
    @Res({ passthrough: true }) response: Response,
  ) {
    const settings = await this.currentSettings(tenantId(request));
    // CSS-C2: Set ETag header on GET so clients can use it for conditional PUT
    this.entityTags.set(response, settings);
    // Authenticated mutable settings are never cacheable. The dashboard reads
    // this representation immediately before a conditional PUT, so a cached
    // ETag would turn an otherwise valid save into a false 412 conflict.
    response.setHeader("Cache-Control", "no-store");
    return settings;
  }

  @ApiOperation({
    summary: "Update checkout settings",
    description:
      "Partial update of checkout settings. Supports optimistic concurrency via If-Match header (ETag from GET). Configurable fields: mode (silent_until_trigger | proactive | manual_only), suppression rules, trigger events, and widget behavior. Validates whitelist — unknown fields are rejected.",
  })
  @ApiResponse({
    status: 200,
    description: "Settings updated; new ETag in response header",
  })
  @ApiResponse({
    status: 400,
    description: "Invalid or unknown settings fields",
  })
  @ApiResponse({
    status: 403,
    description: "Missing configuration:write scope",
  })
  @ApiResponse({
    status: 412,
    description: "ETag mismatch — concurrent modification detected",
  })
  @Put()
  @Idempotent()
  @RequireTenantAccess({ serviceScopes: ["configuration:write"] })
  async update(
    @Req() request: unknown,
    @Res({ passthrough: true }) response: Response,
    @Headers("if-match") ifMatch: string | undefined,
    @Body(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true })) body: CheckoutSettingsEditorPatchDto,
  ) {
    if (body.conversion !== undefined && !validConversion(body.conversion)) {
      throw new BadRequestException("conversion_invalid");
    }
    const merchantId = tenantId(request);
    const current = await this.currentSettings(merchantId);
    this.entityTags.assertIfMatch(normalizeCheckoutSettingsIfMatch(ifMatch), current);
    const updated = await this.updateSettings.execute(
      merchantId,
      body as unknown as CheckoutSettingsPatch,
      current.updatedAt,
    );
    const result = editorSettings(updated, current.idle.agent);
    this.entityTags.set(response, result);
    return result;
  }

  @ApiOperation({
    summary: "Reset checkout settings to defaults",
    description:
      "Clear all custom checkout settings and restore factory defaults. Supports optimistic concurrency via If-Match header. Requires idempotency key.",
  })
  @ApiResponse({
    status: 200,
    description: "Settings reset to defaults; new ETag in response header",
  })
  @ApiResponse({
    status: 403,
    description: "Missing configuration:write scope",
  })
  @ApiResponse({
    status: 412,
    description: "ETag mismatch — concurrent modification detected",
  })
  @Post("reset")
  @Idempotent()
  @RequireTenantAccess({ serviceScopes: ["configuration:write"] })
  async reset(
    @Req() request: unknown,
    @Res({ passthrough: true }) response: Response,
    @Headers("if-match") ifMatch: string | undefined,
  ) {
    const merchantId = tenantId(request);
    const current = await this.currentSettings(merchantId);
    this.entityTags.assertIfMatch(normalizeCheckoutSettingsIfMatch(ifMatch), current);
    const reset = await this.resetSettings.execute(
      merchantId,
      current.updatedAt,
    );
    const result = editorSettings(reset, current.idle.agent);
    this.entityTags.set(response, result);
    return result;
  }

  @ApiOperation({
    summary: "Get checkout context",
    description:
      "Retrieve read-only context information used by checkout (features, constraints, limits). Used by SDK to determine capabilities.",
  })
  @ApiResponse({
    status: 200,
    description: "Checkout context data",
  })
  @ApiResponse({
    status: 403,
    description: "Missing configuration:read scope",
  })
  @Get("context")
  @RequireTenantAccess({ serviceScopes: ["configuration:read"] })
  context(@Req() request: unknown) {
    return this.getContext.execute(tenantId(request));
  }
}

function editorSettings(settings: CheckoutSettings, agent: { tone?: string; persona?: string }) {
  const { idlePolicies: _stored, ...interventionPolicy } = settings.interventionPolicy;
  return {
    ...settings,
    interventionPolicy,
    idle: {
      storefront: idlePolicyFor(settings.interventionPolicy, "storefront"),
      whatsapp: idlePolicyFor(settings.interventionPolicy, "whatsapp"),
      agent,
    },
  };
}

function tenantId(request: unknown): string {
  const principal = currentTenantPrincipal(request as Parameters<typeof currentTenantPrincipal>[0]);
  const requested = (request as { query?: { merchantId?: unknown } }).query?.merchantId;
  if (!principal.tenantId || (requested !== undefined && requested !== principal.tenantId)) {
    throw new ForbiddenException("tenant_mismatch");
  }
  return principal.tenantId;
}

function normalizeCheckoutSettingsIfMatch(ifMatch: string | undefined): string | undefined {
  if (!ifMatch) return ifMatch;
  return ifMatch
    .split(",")
    .map((tag) => tag.trim().replace(/^W\//i, ""))
    .join(", ");
}
