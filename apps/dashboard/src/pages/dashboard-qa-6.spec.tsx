import { experimentWeights } from "./experiments/weights.js";
import { experimentValues } from "./experiments/hooks/useExperimentForm.js";
import { it, expect } from "vitest";
import { couponFormValues, copyCoupon } from "./coupons/useCouponsPage.js";
const original = { id: "1", createdAt: "", code: "ABC", discountType: "fixed" as const, discountValue: 12,
  usedCount: 4, isActive: true, expiresAt: "2027-01-02T03:00:00Z", maxUses: 8, minCartValue: 100 };
it("ZQA16 reopens saved coupon terms on the correct day", () => {
  expect(couponFormValues(original)).toMatchObject({ code: "ABC", discountValue: "12", minCartValue: "100", maxUses: "8", expiresAt: "2027-01-01" });
});

it("ZQA18 archived copy needs a new code and carries no historic uses", () => {
  const copy = copyCoupon(original);
  expect(copy.code).toBe("");
  expect(copy).not.toHaveProperty("usedCount");
  expect(copy.maxUses).toBe("8");
  expect(original.usedCount).toBe(4);
});

const experiment = { id: "e", name: "A/B", description: "Objetivo", status: "draft" as const, sample_size: 100,
  created_at: "", control_variant_id: "a", variants: [{ id: "a", name: "A", system_prompt: "Olá", weight: 60, is_control: true }] };
it("ZQA20 reopens the actual instructions and control weights", () => {
  expect(experimentValues(experiment).variants[0]).toEqual({ name: "A", description: "Olá", weight: 60, is_control: true });
});

it.each(["running", "paused", "completed"] as const)("ZQA21 %s copy omits identities and results", status => {
  const copy = experimentValues({ ...experiment, status, winner_variant_id: "a", metrics: [] });
  expect(copy).not.toHaveProperty("winner_variant_id");
  expect(copy).not.toHaveProperty("metrics");
  expect(copy.variants[0]).not.toHaveProperty("id");
  expect(experiment.variants[0].id).toBe("a");
});

it("ZQA20 shows the saved split and reallocates when adding an approach", () => {
  const variants = [{ weight: 60 }, { weight: 40 }];
  expect(experimentWeights(variants)).toEqual([60, 40]);
  expect(experimentWeights([...variants, {}])).toEqual([34, 33, 33]);
});
