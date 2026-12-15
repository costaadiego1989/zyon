import { BadRequestException, Controller, ForbiddenException, Get, Header, Inject, Param, Query, Req, UseGuards } from "@nestjs/common";
import { DigitalAccessReader } from "../../../digital-access/digital-access.reader.js";
import { BuyerJwtAuthGuard, currentBuyer } from "./buyer-jwt-auth.guard.js";
@Controller("buyer/me/orders")
@UseGuards(BuyerJwtAuthGuard)
export class BuyerDigitalAccessController {
  constructor(@Inject(DigitalAccessReader) private readonly reader: DigitalAccessReader) {}
  @Get(":orderId/digital-access")
  @Header("Cache-Control", "private, no-store")
  async list(@Req() request: { user?: unknown }, @Param("orderId") orderId: string, @Query("merchant_id") merchantId: unknown) {
    const buyer = currentBuyer(request);
    if (typeof merchantId !== "string" || !merchantId.trim() || merchantId.length > 200 || !orderId?.trim() || orderId.length > 200) throw new BadRequestException("digital_order_scope_required");
    if (buyer.merchantId && buyer.merchantId !== merchantId) throw new ForbiddenException("buyer_merchant_mismatch");
    return this.reader.forBuyer({ globalUserId: buyer.globalUserId, merchantId, orderId });
  }
}
