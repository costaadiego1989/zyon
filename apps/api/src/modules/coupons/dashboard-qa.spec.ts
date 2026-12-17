import { BillingPlanMeteringService } from "../payment/domain/billing-plan-guard.js";
import { editCoupon } from "./application/use-cases/edit-coupon.use-case.js";
import { CouponEntity } from "./domain/entities/coupon.entity.js";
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
  const end = "2025-01-02T02:59:59.999Z";
  const time = Date.parse(end) + 1;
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

test("ZQA15 edits are tenant scoped and never overwrite a redemption", async () => {
  const repo = new InMemoryCouponRepository();
  const snap = await new CreateCouponUseCase(repo).execute(base);
  const terms = { code: "NEW", discount_type: "percent", discount_value: 12, min_cart_total: null,
    max_usages: 10, starts_at: base.starts_at, ends_at: null, updated_at: snap.updated_at };
  await assert.rejects(editCoupon(repo, "other", snap.id, terms), /coupon_not_found/);
  await editCoupon(repo, "m", snap.id, terms);
  const updated = (await repo.findById(snap.id, "m"))!.snapshot();
  assert.equal(updated.code, "NEW");
  await repo.save(CouponEntity.rehydrate({ ...updated, usages_count: 2 }));
  const used = { ...terms, updated_at: updated.updated_at };
  await assert.rejects(editCoupon(repo, "m", snap.id, { ...used, code: "OTHER" }), /coupon_already_used/);
  await assert.rejects(editCoupon(repo, "m", snap.id, { ...used, max_usages: 1 }), /coupon_limit/);
  await editCoupon(repo, "m", snap.id, { ...used, max_usages: 5 });
  assert.equal((await repo.findById(snap.id, "m"))!.snapshot().usages_count, 2);
});

test("ZQA17 archived coupons require explicit tenant scoped listing", async () => {
  const repo = new InMemoryCouponRepository();
  const snap = await new CreateCouponUseCase(repo).execute(base);
  await repo.save(CouponEntity.rehydrate({ ...snap, status: "archived" }));
  assert.equal((await repo.findAllByMerchant("m")).length, 0);
  assert.equal((await repo.findAllByMerchant("other", true)).length, 0);
  assert.equal((await repo.findAllByMerchant("m", true))[0].id, snap.id);
});

test("ZQA06 expired coupons release plan capacity and renewal requires activation", async () => {
  const now = new Date("2026-12-17T03:00:00Z");
  const empty = { count: async () => 0 };
  const metering = new BillingPlanMeteringService({
    completedOrder: empty, aiUsageEvent: empty, merchantCommerceConnection: empty, merchantWebhookEndpoint: empty,
    merchantTeamMember: empty, crossSellPromotion: empty,
    coupon: { count: async ({ where }: {where: unknown}) => {
      assert.deepEqual(where, { merchantId: "m", status: "active", OR: [{ endsAt: null }, { endsAt: { gte: now } }] });
      return 1;
    } },
  } as never);
  assert.equal((await metering.getUsage("m", now)).activeCoupons, 1);
  const repo = new InMemoryCouponRepository();
  const original = await new CreateCouponUseCase(repo).execute(base);
  await repo.save(CouponEntity.rehydrate({ ...original, ends_at: "2021-01-01T03:00:00Z" }));
  await editCoupon(repo, "m", original.id, { code: "ABC", discount_type: "percent", discount_value: 10,
    min_cart_total: null, max_usages: null, starts_at: original.starts_at, ends_at: null, updated_at: original.updated_at });
  assert.equal((await repo.findById(original.id, "m"))?.status, "paused");
});
