import test from "node:test";
import assert from "node:assert/strict";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { conversionProviders } from "../checkout.module.js";
import { ConversionResponseService } from "../application/services/conversion-response.service.js";
import { ConversionCouponService } from "../application/services/conversion-coupon.service.js";
import { CheckoutConversionService } from "../application/services/checkout-conversion.service.js";
import { ConversionSnapshotService } from "../application/services/conversion-snapshot.service.js";
import { createPrismaClient } from "../../../shared/persistence/prisma-client.js";
import { PRISMA_CLIENT } from "../../../shared/persistence/persistence.module.js";
import { StartCheckoutUseCase } from "../application/use-cases/start-checkout.use-case.js";
import { CHECKOUT_SETTINGS_REPOSITORY } from "../../checkout-settings/domain/ports/checkout-settings-repository.port.js";
import { getConversionPolicy } from "../../checkout-settings/domain/entities/checkout-settings.entity.js";
import { randomUUID } from "node:crypto";

test("T13-resolve checkout providers and read a merchant quote without external services", async (t) => {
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
    await db.cashbackProgram.delete({ where: { merchantId } });
    await db.$disconnect();
  });
  const methods = { pix: true, card: false, providers: { card: "mercadopago" } };
  const dependencies = new Map<unknown, unknown>([
    [PRISMA_CLIENT, db],
    [CHECKOUT_SETTINGS_REPOSITORY, { get: () => ({ conversion: { storefront: policy } }) }],
    [StartCheckoutUseCase, { getPaymentCapabilities: () => methods }],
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
  const app = await NestFactory.createApplicationContext(CheckoutTest, { logger: false, abortOnError: false });
  t.after(() => app.close());
  for (const Type of [ConversionResponseService, ConversionCouponService, ConversionSnapshotService])
    assert.ok(app.get(Type as Function) instanceof Type);
  const view = await app
    .get(CheckoutConversionService)
    .evaluate({
      merchantId,
      sessionId: "s",
      revision: "0",
      channel: "storefront",
      cart: { total: 100, currency: "BRL", items: [], currentDiscount: 5 },
    });
  assert.equal(view?.savingsCents, 500);
  assert.equal(view?.cashback?.projectedCents, 950);
  assert.deepEqual(view?.payment, ["Pix"]);
  await t.test("T8-C17-provider selection and positive amount gate installment guidance", async () => {
    const terms = async (paymentSelection: "credit_card" | "debit_card" | "pix", total = 100) =>
      (await app.get(CheckoutConversionService).evaluate({
        merchantId, sessionId: "s", revision: "0", channel: "storefront",
        cart: { total, currency: "BRL", items: [] }, paymentMethod: "pix", paymentSelection,
      }))?.payment;
    assert.equal(await terms("credit_card"), undefined);
    methods.card = true;
    assert.deepEqual(await terms("credit_card"), ["Consulte no Mercado Pago se há parcelamento para este pedido."]);
    assert.equal(await terms("debit_card"), undefined);
    assert.equal(await terms("credit_card", 0), undefined);
    assert.deepEqual(await terms("pix"), ["Pix"]);
    methods.providers.card = "stripe";
    assert.equal(await terms("credit_card"), undefined);
  });
});
