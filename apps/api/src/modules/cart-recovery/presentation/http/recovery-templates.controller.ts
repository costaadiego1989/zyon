import { Body, Controller, Get, Header, Post, Put, Req, UseGuards } from "@nestjs/common";
import { TenantGuard } from "../../../../shared/tenant/tenant.guard.js";
import { AuthGuard, currentUser } from "../../../auth/presentation/auth.guard.js";
import { RecoveryTemplateLifecycleUseCase } from "../../../whatsapp-templates/application/use-cases/recovery-template-lifecycle.use-case.js";
import { GenerateRecoveryTemplatesUseCase } from "../../application/use-cases/generate-recovery-templates.use-case.js";
import { RateLimit } from "../../../../shared/rate-limit/rate-limit.decorators.js";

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
  save(@Req() req: { user?: unknown }, @Body() body: unknown) { return this.lifecycle.save(currentUser(req).merchantId, body); }
  @Post("restore")
  async restore(@Req() req: { user?: unknown }, @Body() body: { revision: number; expectedRevision: number }) {
    return this.lifecycle.restore(currentUser(req).merchantId, "cart_recovery", body.revision, body.expectedRevision);
  }
  @Post("generate")
  @RateLimit(3, 60_000)
  generate(@Req() req: { user?: unknown }) { return this.generator.execute(currentUser(req).merchantId); }
}
