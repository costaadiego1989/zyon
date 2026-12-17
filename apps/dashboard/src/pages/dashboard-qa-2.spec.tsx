import { couponState } from "./coupons/coupon-dates.js";
import { formatCouponDate } from "./coupons/CouponsPage.js";
import { it, expect } from "vitest";
import { couponDay, couponInstant } from "./coupons/coupon-dates.js";
it("ZQA07 includes evening and rolls over year in São Paulo", () => {
  expect(couponDay(new Date("2027-01-01T02:59:59.999Z"))).toBe("2026-12-31");
  expect(couponInstant("2026-12-31")).toBe("2026-12-31T03:00:00.000Z");
  expect(couponInstant("2026-12-31", true)).toBe("2027-01-01T02:59:59.999Z");
  expect(couponInstant("2027-01-01T10:00:00Z", true)).toBe("2027-01-01T10:00:00Z");
});

it("ZQA08 separates scheduled, active, paused and expired at the exact boundary", () => {
  const c = { isActive: true, startsAt: couponInstant("2027-01-01"), expiresAt: couponInstant("2027-01-01", true) };
  const start = Date.parse(c.startsAt), end = Date.parse(c.expiresAt);
  expect(couponState(c, start - 1)).toBe("scheduled");
  expect(couponState(c, start)).toBe("active");
  expect(couponState({ ...c, isActive: false }, start)).toBe("paused");
  expect(couponState(c, end)).toBe("active");
  expect(couponState(c, end + 1)).toBe("expired");
  expect(formatCouponDate(c.expiresAt)).toBe("01/01/2027");
});
