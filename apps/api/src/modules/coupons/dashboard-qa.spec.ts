import test from "node:test";
import assert from "node:assert/strict";
import { checkCouponDates, CreateCouponUseCase } from "./application/use-cases/create-coupon.use-case.js";
import { validateCoupon } from "./domain/policies/coupon-validity.policy.js";
import { ToggleCouponActiveUseCase } from "./application/use-cases/toggle-coupon-active.use-case.js";
import { InMemoryCouponRepository } from "./infrastructure/repositories/in-memory-coupon.repository.js";

const base = { merchant_id: "m", code: "ABC", discount_type: "percent" as const, discount_value: 10, starts_at: "2020-01-01T03:00:00Z" };
test("ZQA06 expiration at the first instant of the next day in Brasilia", async () => {
  const repo = new InMemoryCouponRepository();
  const create = new CreateCouponUseCase(repo);
  const end = "2025-01-02T03:00:00Z";
  const time = Date.parse(end);
  checkCouponDates(base.starts_at, end, time - 1);
  assert.throws(() => checkCouponDates(base.starts_at, end, time));
  await assert.rejects(create.execute({ ...base, ends_at: end }), /coupon_invalid_dates/);
  const coupon = { ...await create.execute(base), ends_at: end };
  const cart = { total: 100, items: [] } as never;
  assert.equal(validateCoupon(coupon, cart, undefined, new Date(time - 1)).valid, true);
  assert.deepEqual(validateCoupon(coupon, cart, undefined, new Date(time)), { valid: false, reason: "COUPON_EXPIRED" });
  const toggle = new ToggleCouponActiveUseCase({ findById: async () => ({ status: "paused", snapshot: () => coupon }) } as never, {} as never);
  await assert.rejects(toggle.execute({ id: coupon.id, merchant_id: "m", is_active: true }), /coupon_expired/);
});

test("ZQA13 an inactive coupon cannot redeem and activation checks subscription", async () => {
  const repo = new InMemoryCouponRepository();
  const draft = await new CreateCouponUseCase(repo).execute({ ...base, is_active: false });
  assert.equal((await repo.findById(draft.id, "m"))?.status, "paused");
  assert.equal(validateCoupon(draft, { total: 100, items: [] } as never).valid, false);
  const toggle = new ToggleCouponActiveUseCase(repo, { assertAllowed: async () => { throw new Error("limit"); } } as never);
  await assert.rejects(toggle.execute({ id: draft.id, merchant_id: "m", is_active: true }), /limit/);
  assert.equal((await repo.findById(draft.id, "m"))?.status, "paused");
});
