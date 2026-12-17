import { BadRequestException, ConflictException, Injectable, Inject , Logger} from "@nestjs/common";
import { CouponEntity, type CouponDiscountType } from "../../domain/entities/coupon.entity.js";
import { COUPON_REPOSITORY, type CouponRepository } from "../../domain/ports/coupon-repository.port.js";
import { CorrelationIdStorage } from "../../../../shared/logger/correlation-id.storage.js";

export type CreateCouponInput = {
  merchant_id: string;
  code: string;
  is_active?: boolean;
  discount_type: CouponDiscountType;
  discount_value: number;
  min_cart_total?: number;
  max_usages?: number;
  max_per_buyer?: number;
  allowed_skus?: string[];
  blocked_skus?: string[];
  allowed_regions?: string[];
  blocked_regions?: string[];
  starts_at: string;
  ends_at?: string;
};

export function checkCouponDates(start: string, end?: string | null, now = Date.now()) {
  if (!Number.isFinite(Date.parse(start)) || (end != null &&
    (!Number.isFinite(Date.parse(end)) || Date.parse(end) <= Math.max(Date.parse(start), now)))) {
    throw new BadRequestException("coupon_invalid_dates");
  }
}

@Injectable()
export class CreateCouponUseCase {
  private readonly logger = new Logger(CreateCouponUseCase.name);

  constructor(@Inject(COUPON_REPOSITORY) private readonly repo: CouponRepository) {}

  async execute(input: CreateCouponInput) {
    checkCouponDates(input.starts_at, input.ends_at);
    if (input.is_active !== undefined && typeof input.is_active !== "boolean") throw new BadRequestException("invalid_coupon_status");
    const coupon = CouponEntity.create({
      merchant_id: input.merchant_id,
      code: input.code,
      discount_type: input.discount_type,
      discount_value: input.discount_value,
      min_cart_total: input.min_cart_total ?? null,
      max_usages: input.max_usages ?? null,
      max_per_buyer: input.max_per_buyer ?? null,
      allowed_skus: input.allowed_skus ?? [],
      blocked_skus: input.blocked_skus ?? [],
      allowed_regions: input.allowed_regions ?? [],
      blocked_regions: input.blocked_regions ?? [],
      starts_at: input.starts_at,
      ends_at: input.ends_at ?? null
    }).setActive(input.is_active ?? true);
    if (await this.repo.findByCode(input.merchant_id, coupon.snapshot().code)) {
      throw new ConflictException("coupon_code_already_exists");
    }
    try {
      await this.repo.save(coupon);
    } catch (error) {
      // Preserve a useful conflict even when concurrent creates pass the read.
      if (error && typeof error === "object" && "code" in error && error.code === "P2002") {
        throw new ConflictException("coupon_code_already_exists");
      }
      throw error;
    }
    return coupon.snapshot();
  }
}
