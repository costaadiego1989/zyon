import { test } from "node:test";
import assert from "node:assert/strict";
import { catalogOffers } from "./shopping-recommendation.service.js";

test("automatic offers only quote this merchant's in-stock products without coupons", async () => {
  const products = [
    { id: "local", name: "Disponível", source: "local", inStock: true },
    { id: "sold", name: "Indisponível", source: "local", inStock: false },
    { id: "foreign", name: "Externo", source: "marketplace", inStock: true },
  ] as Parameters<typeof catalogOffers>[2];
  const filters: unknown[] = [];
  const deps = { prisma: { productPromotion: { findMany: async ({ where }: { where: unknown }) => {
    filters.push(where);
    return [];
  } } } } as unknown as Parameters<typeof catalogOffers>[0];
  const offers = await catalogOffers(deps, { merchantId: "shop", sessionId: "s" }, products);
  assert.deepEqual([...offers], []);
  assert.equal(filters.length, 1);
  const criteria = filters[0] as Record<string, unknown>;
  assert.deepEqual(criteria.productId, { in: ["local"] });
  assert.equal(criteria.couponId, null);
  assert.equal(criteria.merchantId, "shop");
  assert.equal(criteria.isActive, true);
});
