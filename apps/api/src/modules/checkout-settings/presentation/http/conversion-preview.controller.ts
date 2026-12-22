import { BadRequestException, Body, Controller, Post, Req, UseGuards, HttpCode } from "@nestjs/common";
import { conversionChannels, type ConversionPreviewRequest } from "@zyon/shared-types";
import { currentTenantPrincipal } from "../../../../shared/auth/tenant-principal.js";
import { RequireTenantAccess } from "../../../integrations/presentation/http/tenant-access.decorator.js";
import { TenantAccessGuard } from "../../../integrations/presentation/http/tenant-access.guard.js";
import { TenantCredentialGuard } from "../../../integrations/presentation/http/tenant-credential.guard.js";
import { ConversionPreviewService } from "../../../checkout/application/services/conversion-preview.service.js";
import { validConversion } from "../../domain/entities/checkout-settings.entity.js";

@Controller("checkout-settings")
@UseGuards(TenantCredentialGuard, TenantAccessGuard)
export class ConversionPreviewController {
  constructor(private readonly service: ConversionPreviewService) {}
  @Post("conversion-preview")
  @HttpCode(200)
  @RequireTenantAccess({ serviceScopes: ["configuration:read"] })
  simulate(@Req() req: Parameters<typeof currentTenantPrincipal>[0], @Body() body: ConversionPreviewRequest) {
    const merchantId = currentTenantPrincipal(req).tenantId;
    if (
      !body ||
      typeof body !== "object" ||
      "merchantId" in body ||
      !conversionChannels.includes(body.channel) ||
      !validConversion({ [body.channel]: body.policy }) ||
      !Number.isSafeInteger(body.quantity) ||
      body.quantity < 1 ||
      [body.variantId, body.acceptedOffer].some(
        (id) => id !== undefined && (typeof id !== "string" || !id.length || id.length > 256)
      )
    )
      throw new BadRequestException("invalid_preview");
    const { channel, policy, quantity, variantId, acceptedOffer } = body;
    return this.service.simulate(merchantId, { channel, policy, quantity, variantId, acceptedOffer });
  }
}
