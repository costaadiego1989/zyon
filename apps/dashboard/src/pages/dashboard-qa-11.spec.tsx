import { expect, it } from "vitest";
import { visibleProductErrors } from "./product-detail/hooks/useProductDetailPage.js";
it("ZQA05 shows only touched fields until submit", () => {
  const errors = { name: "name", simple_sku: "sku", simple_price: "price", simple_weight: "weight" };
  expect(visibleProductErrors(errors, {}, false)).toEqual({});
  expect(visibleProductErrors(errors, { simple_sku: true }, false)).toEqual({ simple_sku: "sku" });
  expect(visibleProductErrors(errors, {}, true)).toEqual(errors);
});
