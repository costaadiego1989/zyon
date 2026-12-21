import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  HttpCode,
  Inject,
  Post,
  Req,
  UseGuards,
} from "@nestjs/common";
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
import { ConversionEventsService } from "../../application/services/conversion-events.service.js";
import { conversionCharge } from "../../application/services/conversion-response.service.js";

const schema = z.strictObject({
  session_id: z.string().regex(/^[A-Za-z0-9:_-]{1,191}$/),
  offerId: z.string().regex(/^[a-f0-9]{64}$/),
  revision: z.string().regex(/^(0|[1-9]\d{0,9})$/),
});

@UseGuards(EmbedAuthGuard)
@Controller("embed/checkout/conversion")
export class ConversionExposureController {
  constructor(
    private readonly guards: EmbedCheckoutGuardHelper,
    private readonly evaluator: CheckoutConversionService,
    private readonly events: ConversionEventsService,
    @Inject(PRISMA_CLIENT) private readonly db: PrismaClient
  ) {}
  @Post("exposure")
  @HttpCode(204)
  @RequireEmbedScope("checkout:start")
  async record(@Req() req: EmbedHttpRequest, @Body() body: unknown) {
    const data = schema.safeParse(body);
    if (!data.success) throw new BadRequestException("conversion_request_invalid");
    const { session_id: sessionId, revision, offerId } = data.data;
    const claims = req.embedClaims!;
    if (claims.whatsappCheckoutSessionId) throw new ForbiddenException("whatsapp_receipt_required");
    const scope = { sessionId, merchantId: claims.merchantId };
    await this.guards.assertSessionBelongsToEmbedMerchant(claims, sessionId);
    const session = await this.guards.loadSession(scope.merchantId, sessionId);
    if (
      !session ||
      String(session.persistenceVersion) !== revision ||
      (await conversionCharge(this.db, scope))
    )
      throw new ConflictException("conversion_stale");
    const { cart, shipping, paymentMethod } = session;
    const view = await this.evaluator.evaluate({
      ...scope,
      cart,
      shipping,
      paymentMethod,
      revision,
      channel: "storefront",
    });
    if (!view?.action || view.action.offerId !== offerId || view.action.revision !== revision)
      throw new ConflictException("conversion_stale");
    const feature = view.action.kind;
    if (!claims.scopes?.includes(feature === "coupon" ? "coupons:apply" : "offers:apply"))
      throw new ForbiddenException("embed_scope_not_granted");
    await this.events.record(scope, "conversion_exposed", {
      channel: "storefront",
      strategy: view.strategy,
      offerId,
      feature,
      stage: paymentMethod ? "payment" : shipping ? "shipping" : "cart",
    });
  }
}
