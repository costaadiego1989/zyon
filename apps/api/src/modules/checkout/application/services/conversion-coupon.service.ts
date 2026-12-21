import { ConflictException } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import type { ConversionAction } from "@zyon/shared-types";
import type { ConversionInput } from "./conversion-snapshot.service.js";
import type { ApplyCouponUseCase } from "../../../coupons/application/use-cases/apply-coupon.use-case.js";

interface CouponCommand {
  executeForCheckoutInTransaction(
    ...args: Parameters<ApplyCouponUseCase["executeForCheckoutInTransaction"]>
  ): Promise<{ result: { discount_applied: number; shipping_discount_applied?: number } }>;
}
export class ConversionCouponService {
  constructor(private readonly command: CouponCommand) {}
  async apply(
    tx: Prisma.TransactionClient,
    input: ConversionInput,
    action: Extract<ConversionAction, { kind: "coupon" }>
  ) {
    if (action.expiresAt !== undefined && !(Date.parse(action.expiresAt) > Date.now()))
      throw new ConflictException("conversion_expired");
    const { result } = await this.command.executeForCheckoutInTransaction(tx, {
      merchant_id: input.merchantId,
      session_id: input.sessionId,
      code: action.code,
      expectedVersion: Number(input.revision),
    });
    return Math.round((result.discount_applied + (result.shipping_discount_applied ?? 0)) * 100);
  }
}
