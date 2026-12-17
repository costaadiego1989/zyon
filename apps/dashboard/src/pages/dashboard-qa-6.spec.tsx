import { it, expect } from "vitest";
import { couponFormValues } from "./coupons/useCouponsPage.js";
const original = { id: "1", createdAt: "", code: "ABC", discountType: "fixed" as const, discountValue: 12,
  usedCount: 4, isActive: true, expiresAt: "2027-01-02T03:00:00Z", maxUses: 8, minCartValue: 100 };
it("ZQA16 reopens saved coupon terms on the correct day", () => {
  expect(couponFormValues(original)).toMatchObject({ code: "ABC", discountValue: "12", minCartValue: "100", maxUses: "8", expiresAt: "2027-01-01" });
});
