import { test } from "node:test";
import { NestFactory } from "@nestjs/core";
import { Module } from "@nestjs/common";
import { CATALOG_CACHE } from "../../domain/ports/catalog-cache.port.js";
import assert from "node:assert/strict";
import { DeleteProductUseCase } from "./delete-product.use-case.js";
import { UpdateProductUseCase } from "./update-product.use-case.js";
import { ListPublicStorefrontProductsUseCase } from "./list-public-storefront-products.use-case.js";

test("withdrawals invalidate catalog after persistence and before returning", async () => {
  const events: string[] = [];
  const cache = { invalidateMerchant: async (id: string) => events.push(id) } as never;
  const repo = {
    update: async () => { events.push("updated"); return { id: "p", merchantId: "shop", isActive: false }; },
    softDelete: async () => events.push("deleted"),
  } as never;
  await new UpdateProductUseCase(repo, undefined, cache).execute({ merchantId: "shop", productId: "p", isActive: false });
  await new DeleteProductUseCase(repo, undefined, cache).execute("shop", "p");
  assert.deepEqual(events, ["updated", "shop", "deleted", "shop"]);
});
test("public projection discards inactive and foreign results", async () => {
  const products = [{ merchantId: "shop", isActive: false }, { merchantId: "other", isActive: true }];
  const service = new ListPublicStorefrontProductsUseCase({
    search: async () => ({ products }), findById: async () => products[0],
  } as never);
  assert.deepEqual((await service.execute({ merchantId: "shop" })).products, []);
  await assert.rejects(service.get("shop", "p"), /storefront_product_not_found/);
});

test("both withdrawal paths invalidate the owning merchant through the existing cache binding", async () => {
  const invalidated: string[] = [];
  @Module({ providers: [
    DeleteProductUseCase, UpdateProductUseCase,
    { provide: "ProductRepositoryPort", useValue: {
      softDelete: async () => undefined,
      update: async () => ({ id: "p", merchantId: "shop", isActive: false }),
    } },
    { provide: CATALOG_CACHE, useValue: { invalidateMerchant: async (id: string) => { invalidated.push(id); } } },
  ] })
  class WithdrawalFixture {}
  const ref = await NestFactory.createApplicationContext(WithdrawalFixture, { logger: false, abortOnError: false });
  try {
    await ref.get(UpdateProductUseCase).execute({ merchantId: "shop", productId: "p", isActive: false });
    await ref.get(DeleteProductUseCase).execute("shop", "p");
    assert.deepEqual(invalidated, ["shop", "shop"]);
  } finally {
    await ref.close();
  }
});
