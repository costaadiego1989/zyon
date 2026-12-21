import { BadRequestException, Controller, Get, Header, Inject, Query, Req, UseGuards } from "@nestjs/common";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { PRISMA_CLIENT } from "../../../../shared/persistence/persistence.module.js";
import {
  EmbedCheckoutGuardHelper,
  type EmbedHttpRequest,
} from "../../../embed/presentation/http/embed-checkout.controller.js";
import { EmbedAuthGuard } from "../../../embed/presentation/http/embed-auth.guard.js";
import { RequireEmbedScope } from "../../../embed/presentation/http/embed-scope.decorator.js";
import { CheckoutConversionService } from "../../application/services/checkout-conversion.service.js";
import { conversionCharge } from "../../application/services/conversion-response.service.js";

@UseGuards(EmbedAuthGuard)
@Controller("embed/checkout/conversion")
export class ConversionReadController {
  constructor(
    private readonly guards: EmbedCheckoutGuardHelper,
    private readonly conversion: CheckoutConversionService,
    @Inject(PRISMA_CLIENT) private readonly db: PrismaClient
  ) {}
  @Get()
  @Header("Cache-Control", "private, no-store")
  @RequireEmbedScope("checkout:start")
  async read(@Req() request: EmbedHttpRequest, @Query() query: unknown) {
    const parsed = z.strictObject({
      session_id: z.string().regex(/^[A-Za-z0-9:_-]{1,191}$/),
      payment_selection: z.enum(["pix", "credit_card", "debit_card", "boleto", "crypto"]).optional(),
    }).safeParse(query);
    if (!parsed.success) throw new BadRequestException("conversion_request_invalid");
    const embed = request.embedClaims!;
    const merchantId = embed.merchantId,
      sessionId = parsed.data.session_id;
    await this.guards.assertSessionBelongsToEmbedMerchant(embed, sessionId);
    const session = await this.guards.loadSession(merchantId, sessionId);
    if (session?.persistenceVersion === undefined) return {};
    const { cart, shipping, paymentMethod, persistenceVersion } = session;
    const conversion = await this.conversion.evaluate({
      merchantId,
      sessionId,
      cart,
      shipping,
      paymentMethod,
      paymentSelection: parsed.data.payment_selection,
      revision: String(persistenceVersion),
      chargeActive: await conversionCharge(this.db, { merchantId, sessionId }),
      channel: embed.whatsappCheckoutSessionId ? "whatsapp" : "storefront",
    });
    if (
      conversion?.action &&
      !embed.scopes?.includes(conversion.action.kind === "coupon" ? "coupons:apply" : "offers:apply")
    ) {
      const { action: _action, countdown: _countdown, ...benefits } = conversion;
      return { conversion: benefits };
    }
    return { conversion };
  }
}
