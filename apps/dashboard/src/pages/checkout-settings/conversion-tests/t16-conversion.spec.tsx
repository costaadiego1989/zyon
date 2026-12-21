import { expect, it } from "vitest";
import { applyStrategyToBoth, editConversion, recommendConversion, conversionPolicy } from "../lib/draft.js";
it("T16-C6-recommend eight features only in the selected channel", () => {
  const next = recommendConversion({}, "whatsapp");
  expect(next.storefront).toBeUndefined();
  expect(next.whatsapp).toEqual({
    intelligent: true,
    strategy: "savings",
    features: {
      coupon: true,
      countdown: true,
      shipping: true,
      reviews: true,
      complement: true,
      payment: true,
      cashback: true,
      savings: true,
    },
  });
});
it("T16-C27-preserve saved ranking", () => {
  const saved = editConversion({}, "storefront", { strategy: "ticket" });
  expect(recommendConversion(saved, "storefront").storefront?.strategy).toBe("ticket");
  expect(conversionPolicy(saved, "storefront").intelligent).toBe(false);
});
it("T16-C30-copy strategy without linking activation", () => {
  const saved = editConversion(recommendConversion({}, "whatsapp"), "whatsapp", { strategy: "balanced" });
  const both = applyStrategyToBoth(saved, "whatsapp");
  expect(both.whatsapp).toEqual(saved.whatsapp);
  expect(both.storefront?.strategy).toBe("balanced");
  expect(both.storefront?.intelligent).toBe(false);
  expect(Object.values(both.storefront!.features)).toEqual(Array(8).fill(false));
});
