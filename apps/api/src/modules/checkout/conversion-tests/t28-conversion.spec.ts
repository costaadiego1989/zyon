import test from "node:test";
import assert from "node:assert/strict";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { conversionProviders } from "../checkout.module.js";
import { createPrismaClient } from "../../../shared/persistence/prisma-client.js";
import { PRISMA_CLIENT } from "../../../shared/persistence/persistence.module.js";
import { StartCheckoutUseCase } from "../application/use-cases/start-checkout.use-case.js";
import { getConversionPolicy } from "../../checkout-settings/domain/entities/checkout-settings.entity.js";
import { randomUUID } from "node:crypto";

import { ConversionPreviewService } from "../application/services/conversion-preview.service.js";
import type { TestContext } from "node:test";
async function fixture(t: TestContext) {
  const url = new URL(process.env.TEST_DATABASE_URL!);
  assert.equal(url.hostname, "127.0.0.1");
  const db = createPrismaClient(url.href);
  const merchantId = randomUUID();
  const policy = getConversionPolicy({}, "storefront");
  policy.features.payment = policy.features.savings = policy.features.cashback = true;
  await db.cashbackProgram.create({
    data: {
      merchantId,
      status: "active",
      published: {
        minimumEarnCents: 5000,
        earnRateBps: 1000,
        maximumEarnPerOrderCents: null,
        allowWithDiscounts: true,
      },
    },
  });
  t.after(async () => {
    await db.product.deleteMany({ where: { merchantId } });
    await db.cashbackProgram.delete({ where: { merchantId } });
    await db.$disconnect();
  });

  const variantId = randomUUID();
  await db.product.create({
    data: {
      merchantId,
      name: "Livro",
      variants: {
        create: {
          id: variantId,
          sku: "book",
          price: { create: { basePriceInCents: 3000 } },
          stock: { create: { quantity: 4 } },
        },
      },
    },
  });
  const dependencies = new Map<unknown, unknown>([
    [PRISMA_CLIENT, db],
    [StartCheckoutUseCase, { getPaymentCapabilities: () => ({ pix: true }) }],
  ]);
  const tokens = new Set(conversionProviders.flatMap((p) => p.inject as unknown[]));
  @Module({
    providers: [
      ...conversionProviders,
      ...[...tokens]
        .filter((token) => !conversionProviders.some((p) => p.provide === token))
        .map((token) => ({ provide: token as symbol, useValue: dependencies.get(token) ?? {} })),
    ],
  })
  class CheckoutTest {}
  const app = await NestFactory.createApplicationContext(CheckoutTest, {
    logger: false,
    abortOnError: false,
  });
  t.after(() => app.close());

  const run = (quantity = 1) =>
    app
      .get(ConversionPreviewService)
      .simulate(merchantId, { policy, channel: "whatsapp", variantId, quantity });
  return { db, where: { merchantId }, run, variantId };
}
test("T28-C45-real cashback threshold follows quantity", async (t) => {
  const { run } = await fixture(t);
  assert.equal((await run()).view?.cashback?.gapCents, 2000);
  assert.equal((await run(2)).view?.cashback?.projectedCents, 600);
});
test("T28-C47-no purchase or reservation", async (t) => {
  const { db, where, run, variantId } = await fixture(t);
  assert.equal((await run(2)).totalCents, 6000);
  await assert.rejects(run(5));
  assert.equal(await db.stockReservation.count({ where: { variantId } }), 0);
  assert.equal(await db.completedOrder.count({ where }), 0);
  assert.equal(await db.paymentIntent.count({ where }), 0);
  assert.equal(await db.couponRedemption.count({ where }), 0);
  assert.equal(await db.cashbackReservation.count({ where }), 0);
});
test("T28-C48-conversation produces no customer messages", async (t) => {
  const { db, where, run } = await fixture(t);
  assert.deepEqual((await run()).view?.payment, ["Pix"]);
  assert.equal(await db.outboxMessage.count({ where }), 0);
});
test("T28-C50-no commercial session or event", async (t) => {
  const { db, where, run } = await fixture(t);
  assert.equal((await run()).items[0].name, "Livro");
  assert.equal(await db.checkoutSession.count({ where }), 0);
  assert.equal(await db.checkoutEvent.count({ where }), 0);
});

import { previewComplement } from "../application/services/preview-complement.js";
test("T28-priced complement uses current promotion and catalog without reserving digital stock", async (t) => {
  const { db, where, run } = await fixture(t);
  const { merchantId } = where;
  const variantId = randomUUID(),
    suggestion_id = randomUUID();
  const book = await db.product.findFirstOrThrow({ where, include: { variants: true } });
  const pen = await db.product.create({
    data: {
      merchantId,
      name: "Guia",
      type: "digital",
      variants: { create: { id: variantId, sku: "guide", price: { create: { basePriceInCents: 1000 } } } },
    },
  });
  const promotion = await db.crossSellPromotion.create({
    data: {
      id: suggestion_id,
      merchantId,
      name: "Kit",
      trigger: { sku_in_cart: ["book"] },
      recommendedSkus: ["guide"],
      discountPercent: 20,
      maxDiscountPercent: 20,
      startsAt: new Date(0),
    },
  });
  try {
    assert.ok((await run()).products.some((p) => p.variantId === variantId));
    const price = previewComplement(
      {
        merchantId,
        sessionId: "preview",
        channel: "whatsapp",
        revision: "0",
        cart: {
          total: 30,
          currency: "BRL",
          items: [
            {
              sku: "book",
              price: 30,
              name: "Livro",
              quantity: 1,
              product_id: book.id,
              variantId: book.variants[0].id,
            },
          ],
        },
      },
      {
        sku: "guide",
        variant_id: variantId,
        product_id: pen.id,
        suggestion_id,
        name: "Guia",
        unit_price: 10,
      },
      promotion,
      30
    );
    assert.equal(price?.items.find((i) => i.variantId === variantId)?.unitPriceCents, 800);
    assert.equal(price?.payableMerchandiseCents, 3800);
    assert.equal(await db.crossSellSuggestion.count({ where }), 0);
  } finally {
    await db.crossSellPromotion.delete({ where: { id: suggestion_id } });
  }
});

test("cart preview displays the first image for the selected variant", async t => {
  const { db, run } = await fixture(t);
  const item = (await run()).items[0];
  assert.equal(item.imageUrl, undefined);
  await db.productMedia.createMany({ data: [
    { variantId: item.variantId, order: 2, url: "https://example.test/back.jpg" },
    { variantId: item.variantId, order: 1, url: "https://example.test/front.jpg" },
  ] });
  assert.equal((await run()).items[0].imageUrl, "https://example.test/front.jpg");
});
