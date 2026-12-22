import { BadRequestException, Body, Controller, Get, Header, Post, Put, Req, UseGuards } from "@nestjs/common";
import { TenantGuard } from "../../../../shared/tenant/tenant.guard.js";
import { AuthGuard, currentUser } from "../../../auth/presentation/auth.guard.js";
import type { RecoveryStepEdit, RecoveryStepRestore } from "../../../whatsapp-templates/domain/ports/recovery-template-lifecycle.port.js";
import { publicRecoveryVersion, RecoveryTemplateLifecycleUseCase } from "../../../whatsapp-templates/application/use-cases/recovery-template-lifecycle.use-case.js";
import { GenerateRecoveryTemplatesUseCase, type RecoveryDraftTones } from "../../application/use-cases/generate-recovery-templates.use-case.js";
import { RateLimit } from "../../../../shared/http/rate-limit.guard.js";

function hasOnlyFields(body: unknown, fields: string[]) {
  return !!body && typeof body === "object" && !Array.isArray(body) &&
    Object.keys(body).every(key => fields.includes(key));
}

@Controller("cart-recovery/templates")
@UseGuards(AuthGuard, TenantGuard)
export class RecoveryTemplatesController {
  constructor(
    private readonly lifecycle: RecoveryTemplateLifecycleUseCase,
    private readonly generator: GenerateRecoveryTemplatesUseCase,
  ) {}
  @Get()
  @Header("Cache-Control", "no-store")
  get(@Req() req: { user?: unknown }) { return this.lifecycle.get(currentUser(req).merchantId); }
  @Put()
  save(@Req() req: { user?: unknown }, @Body() body: unknown) {
    const { merchantId, userId } = currentUser(req);
    if (hasOnlyFields(body, ["email", "whatsapp", "merchantId"])) return this.lifecycle.save(merchantId, body);
    if (!hasOnlyFields(body, ["step", "channel", "expectedRevision", "tone", "customTone", "subject", "body"])) {
      throw new BadRequestException("invalid_template");
    }
    // The lifecycle validates the channel content, tone and revision before creating a version.
    return this.lifecycle.saveStep(merchantId, userId, body as RecoveryStepEdit).then(publicRecoveryVersion);
  }
  @Post("restore")
  async restore(@Req() req: { user?: unknown }, @Body() body: RecoveryStepRestore | { revision: number; expectedRevision: number }) {
    const { merchantId, userId } = currentUser(req);
    if (!Number.isSafeInteger(body?.expectedRevision) || body.expectedRevision < 0) {
      throw new BadRequestException("invalid_template_revision");
    }
    if ("revision" in body) {
      if (!hasOnlyFields(body, ["revision", "expectedRevision"]) || !Number.isSafeInteger(body.revision) || body.revision < 1) {
        throw new BadRequestException("invalid_template_revision");
      }
      return this.lifecycle.restore(merchantId, "cart_recovery", body.revision, body.expectedRevision);
    }
    if (!hasOnlyFields(body, ["versionId", "step", "channel", "expectedRevision"])) {
      throw new BadRequestException("invalid_template");
    }
    return publicRecoveryVersion(await this.lifecycle.restoreStep(merchantId, userId, body));
  }
  @Post("generate")
  @RateLimit(3)
  generate(@Req() req: { user?: unknown }, @Body() body?: { step: number; tones: RecoveryDraftTones }) {
    const { merchantId } = currentUser(req);
    if (body === undefined || hasOnlyFields(body, [])) return this.generator.execute(merchantId);
    if (!hasOnlyFields(body, ["step", "tones"]) || !hasOnlyFields(body.tones, ["email", "whatsapp"])) {
      throw new BadRequestException("invalid_recovery_tone");
    }
    for (const tone of [body.tones.email, body.tones.whatsapp]) {
      if (!hasOnlyFields(tone, ["expectedRevision", "tone", "customTone"])) throw new BadRequestException("invalid_recovery_tone");
      if (!Number.isSafeInteger(tone.expectedRevision) || tone.expectedRevision < 0) throw new BadRequestException("invalid_template_revision");
    }
    return this.generator.execute(merchantId, body.step, body.tones);
  }
}
