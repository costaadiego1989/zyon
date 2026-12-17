import { AddProductUseCase } from "./application/use-cases/add-product.use-case.js";
import { CreateCategoryUseCase } from "./application/use-cases/create-category.use-case.js";
import test from "node:test";
import assert from "node:assert/strict";
import { createPrismaClient } from "../../shared/persistence/prisma-client.js";
import { lockCatalogMerchant } from "../../shared/persistence/catalog-stock-ledger.js";
import { assertAvailableSkus } from "../../shared/persistence/catalog-sku.js";
import { productInputError } from "./domain/services/product-input-validation.js";

test("ZQA01 duplicate variants in the same import", () => {
  const variants = ["  AbC", "abc "].map(sku => ({ sku, attributes: {}, weightGrams: 50, basePriceInCents: 123 }));
  assert.equal(productInputError({ merchantId: "m", name: "Test", variants }), "duplicate_sku_in_product:abc");
});

test("ZQA01 concurrent creation, own edit, another product and another merchant", { skip: !process.env.ZYON_QA_PG }, async () => {
  const url = process.env.ZYON_QA_PG!;
  assert.equal(new URL(url).hostname, "127.0.0.1");
  const db = createPrismaClient(url);
  const schema = "qa_sku_" + process.pid;
  try {
    await db.$executeRawUnsafe("CREATE SCHEMA " + schema);
    const run = (store: string, id: string, sku: string, edit = false) => db.$transaction(async tx => {
      await tx.$executeRawUnsafe("SET LOCAL search_path TO " + schema);
      await lockCatalogMerchant(tx, store);
      await assertAvailableSkus(tx, store, [{ id: edit ? id : undefined, sku }]);
      if (!edit) await tx.$executeRaw`INSERT INTO product_variants VALUES (${id}, ${store} || ${id}, ${sku})`;
    });
    await db.$transaction(async tx => {
      await tx.$executeRawUnsafe("SET LOCAL search_path TO " + schema);
      await tx.$executeRaw`CREATE TABLE merchants (id text primary key)`;
      await tx.$executeRaw`CREATE TABLE products (id text primary key, merchant_id text)`;
      await tx.$executeRaw`CREATE TABLE product_variants (id text primary key, product_id text, sku text)`;
      await tx.$executeRaw`INSERT INTO merchants VALUES ('a'), ('b')`;
      await tx.$executeRaw`INSERT INTO products VALUES ('a1','a'),('a2','a'),('b3','b')`;
    });
    const results = await Promise.allSettled([run("a","1"," AbC "),run("a","2","abc")]);
    assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
    const winner = results[0].status === "fulfilled" ? "1" : "2";
    await run("a",winner,"ABC",true);
    await assert.rejects(run("a","other"," abc ",true), /sku_already_exists:abc/);
    await run("b","3","ABC");
  } finally {
    await db.$executeRawUnsafe("DROP SCHEMA IF EXISTS " + schema + " CASCADE");
    await db.$disconnect();
  }
});

test("ZQA03 category conflict is stable even after the preflight lookup", async () => {
  for (const existing of [null, { id: "old" }]) {
    const useCase = new CreateCategoryUseCase({ productCategory: {
      findUnique: async () => existing,
      create: async () => { throw { code: "P2002" }; },
    } } as never);
    await assert.rejects(useCase.execute("m", { name: "Nova" }), /category_slug_already_exists/);
  }
});

test("ZQA09 draft status reaches storage and product event on first write", async () => {
  for (const isActive of [false, true]) {
    const writes: boolean[] = [];
    const add = new AddProductUseCase({
      findExistingVariantSkus: async () => [],
      update: async () => {},
      create: async (data: { isActive: boolean }) => { writes.push(data.isActive); return { ...data, id: "1" }; },
    } as never, { execute: async () => ({}) } as never, {
      publish: async (event: {payload: {isActive: boolean}}) => { writes.push(event.payload.isActive); }
    } as never);
    await add.execute({ merchantId: "a", name: "Test", isActive, variants: [
      { sku: "ABC", attributes: {}, basePriceInCents: 100, weightGrams: 10 }
    ] });
    assert.deepEqual(writes, [isActive, isActive]);
  }
});

test("ZQA11 category persists inactive or active immediately", async () => {
  const create = new CreateCategoryUseCase({ productCategory: {
    findUnique: async () => null,
    create: async ({ data }: { data: object }) => ({ ...data, createdAt: new Date(), updatedAt: new Date() }),
  } } as never);
  for (const isActive of [false, true]) {
    assert.equal((await create.execute("a", { name: "Books", isActive })).is_active, isActive);
  }
});
