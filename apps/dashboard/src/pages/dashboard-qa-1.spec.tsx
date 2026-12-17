import { it, expect } from "vitest";
import { validateVariants } from "./product-detail/utils/product-validation.js";
import { emptyVariant } from "./product-detail/hooks/useVariantManager.js";

it("ZQA02 marks the second duplicate SKU and clears it after correction", () => {
  const variants = ["AbC", " abc "].map(sku => ({ ...emptyVariant(), sku }));
  expect(validateVariants(variants).variant_1_sku).toBe("SKU duplicado");
  variants[1].sku = "def";
  expect(validateVariants(variants).variant_1_sku).toBeUndefined();
});
