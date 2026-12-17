import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";
import { z } from "zod";
import { CouponEntity } from "../../domain/entities/coupon.entity.js";
import type { CouponRepository } from "../../domain/ports/coupon-repository.port.js";
import { checkCouponDates } from "./create-coupon.use-case.js";

const terms = z.strictObject({
  code: z.string().trim().min(1).transform(value => value.toUpperCase()),
  discount_type: z.enum(["percent", "fixed", "shipping_free", "shipping_percent", "shipping_fixed"]),
  discount_value: z.number().nonnegative(),
  min_cart_total: z.number().nonnegative().nullable(),
  max_usages: z.number().int().positive().max(2147483647).nullable(),
  starts_at: z.iso.datetime({ offset: true }),
  ends_at: z.iso.datetime({ offset: true }).nullable(),
  updated_at: z.iso.datetime({ offset: true }),
});

export async function editCoupon(repo: CouponRepository, merchantId: string, id: string, input: unknown) {
  const parsed = terms.safeParse(input);
  if (!parsed.success) throw new BadRequestException("coupon_invalid_terms");
  const current = await repo.findById(id, merchantId);
  if (!current || current.status === "archived") throw new NotFoundException("coupon_not_found");
  const before = current.snapshot();
  if (before.strategy_incentive_execution_id) throw new ConflictException("COUPON_MANAGED_BY_STRATEGY");
  const { updated_at, ...patch } = parsed.data;
  if (updated_at !== before.updated_at) throw new ConflictException("coupon_changed");
  if (before.usages_count && (patch.code !== before.code || patch.discount_type !== before.discount_type ||
    patch.discount_value !== before.discount_value || patch.min_cart_total !== before.min_cart_total)) {
    throw new ConflictException("coupon_already_used");
  }
  if (patch.max_usages !== null && patch.max_usages < before.usages_count) throw new BadRequestException("coupon_limit_below_usage");
  checkCouponDates(patch.starts_at, patch.ends_at);
  let next: CouponEntity;
  try {
    next = CouponEntity.rehydrate({ ...current.update(patch).snapshot(), code: patch.code,
      status: before.status === "expired" || (before.ends_at && Date.parse(before.ends_at) <= Date.now()) ? "paused" : before.status });
  } catch { throw new BadRequestException("coupon_invalid_terms"); }
  if (!await repo.edit(current, next)) throw new ConflictException("coupon_changed");
}
