import { BadRequestException, Body, Controller, ForbiddenException, Post, Req, UseGuards } from "@nestjs/common";
import { z } from "zod";
import {
  EmbedCheckoutGuardHelper,
  type EmbedHttpRequest,
} from "../../../embed/presentation/http/embed-checkout.controller.js";
import { EmbedAuthGuard } from "../../../embed/presentation/http/embed-auth.guard.js";
import { RequireEmbedScope } from "../../../embed/presentation/http/embed-scope.decorator.js";
import { ConversionResponseService } from "../../application/services/conversion-response.service.js";

const responseSchema = z.strictObject({
  session_id: z.string().regex(/^[A-Za-z0-9:_-]{1,191}$/),
  offerId: z.string().regex(/^[a-f0-9]{64}$/),
  revision: z.string().regex(/^(0|[1-9]\d{0,9})$/),
  kind: z.enum(["coupon", "complement"]),
  decision: z.enum(["accept", "decline"]),
});

@UseGuards(EmbedAuthGuard)
@Controller("embed/checkout/conversion")
export class ConversionActionController {
  constructor(
    private readonly guards: EmbedCheckoutGuardHelper,
    private readonly responses: ConversionResponseService
  ) {}
  @Post()
  @RequireEmbedScope("checkout:start")
  async respond(@Req() request: EmbedHttpRequest, @Body() body: unknown) {
    const parsed = responseSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException("conversion_request_invalid");
    const { session_id: sessionId, ...action } = parsed.data;
    const embed = request.embedClaims!;
    if (!embed.scopes?.includes(action.kind === "coupon" ? "coupons:apply" : "offers:apply"))
      throw new ForbiddenException("embed_scope_not_granted");
    await this.guards.assertSessionBelongsToEmbedMerchant(embed, sessionId);
    return this.responses.respond({
      ...action,
      sessionId,
      merchantId: embed.merchantId,
      channel: embed.whatsappCheckoutSessionId ? "whatsapp" : "storefront",
    });
  }
}
