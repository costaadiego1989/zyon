import "reflect-metadata";
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { ForbiddenException } from "@nestjs/common";
import { withWhatsAppCartAdmission } from "../../../../shared/whatsapp/whatsapp-cart-admission.js";
import { withStorefrontCartInTransaction } from "../../../storefront/infrastructure/repositories/storefront-cart-transaction.js";
import { PrismaAuthRepository } from "../../../auth/infrastructure/prisma-auth.repository.js";
import { PrismaClient } from "@prisma/client";
import { BILLING_PLANS } from "../../domain/billing-plans.js";
import { BillingPlanMeteringService } from "./billing-plan-guard.js";
import { PrismaOrderQuotaRepository } from "./prisma-order-quota.repository.js";
import { OrderQuotaService } from "../../application/services/order-quota.service.js";
import { OrderQuotaNoticePublisher } from "../../application/services/order-quota-notice.publisher.js";
import { createStartCheckoutUseCase } from "../../../checkout/application/use-cases/start-checkout.fixture.js";

const url = process.env.STARTER_SALES_TEST_DATABASE_URL;
const isolated = url === "postgresql://zyon_check@127.0.0.1:56528/checkout_edits_qa?schema=release_qa";

test("Starter admissions use the billing account, persisted channel and per-store counts", { skip: !isolated }, async t => {
  const prisma = new PrismaClient({ datasources: { db: { url } } });
  const a = randomUUID(), b = randomUUID(), branch = randomUUID(), sessionId = randomUUID();
  const prices = ["STRIPE_BILLING_PRICE_STARTER_179", "STRIPE_BILLING_PRICE_STARTER_179_ANNUAL"];
  const previous = prices.map(name => process.env[name]);
  const features = BILLING_PLANS.starter179.features;
  const enabled = features.whatsappSeller;
  t.after(async () => {
    features.whatsappSeller = enabled;
    prices.forEach((key, i) => { if (previous[i] === undefined) delete process.env[key]; else process.env[key] = previous[i]; });
    await prisma.$disconnect();
  });
  const rollback = new Error("rollback_synthetic_sales");
  const now = new Date();
  const wa = { channel: "whatsapp" } as const;
  await assert.rejects(prisma.$transaction(async tx => {
    const auth = new PrismaAuthRepository(tx as PrismaClient);
    for (const mode of ["password", "oauth"]) {
      const merchantId = randomUUID();
      const input = { merchantId, merchantName: "QA", email: merchantId + "@example.test" };
      const start = Date.now();
      if (mode === "password") await auth.createMerchantWithOwner({ ...input, passwordHash: "disabled-qa" });
      else await auth.createMerchantWithOAuthOwner({ ...input, oauthProvider: "google", oauthProviderId: randomUUID() });
      const trial = await tx.merchantBillingSubscription.findUniqueOrThrow({ where: { merchantId } });
      const expires = trial.trialEndsAt!.getTime();
      assert.equal(trial.status, "trialing");
      assert.ok(expires >= start + 7 * 86_400_000 && expires <= Date.now() + 7 * 86_400_000);
    }
    const repository = new PrismaOrderQuotaRepository(tx);
    const service = new OrderQuotaService(repository, new BillingPlanMeteringService(tx as PrismaClient),
      new OrderQuotaNoticePublisher(repository));
    const checkout = createStartCheckoutUseCase({} as any, {}, { orderQuota: service });
    for (const [i, merchantId] of [a, b].entries()) {
      await tx.merchant.create({ data: { id: merchantId, name: "Starter QA" } });
      const stripePriceId = "test_" + randomUUID();
      process.env[prices[i]] = stripePriceId;
      await tx.merchantBillingSubscription.create({ data: { merchantId, planKey: "growth", status: "active", stripePriceId } });
      await tx.checkoutSession.create({ data: { merchantId, sessionId, globalUserId: randomUUID(), conversationId: sessionId,
        serviceOrigin: i ? "storefront" : "whatsapp", cart: {}, createdAt: now, updatedAt: now } });
      const admitted = await service.assertCanAcceptNewSales(merchantId, now, wa);
      assert.equal(admitted.plan, "starter179");
      assert.equal(admitted.limit, 100);
    }
    await tx.merchant.create({ data: { id: branch, name: "Branch QA", billingAccountMerchantId: a } });
    await tx.$executeRawUnsafe("SAVEPOINT cart_write");
    let callbackExecuted = false;
    await assert.rejects(withWhatsAppCartAdmission({
      merchantId: a,
      check: async writer => { await service.assertCanAcceptNewSales(a, now, wa, writer); },
    }, () => withStorefrontCartInTransaction(tx, a, sessionId, async (_writer, cart) => {
      callbackExecuted = true;
      cart.items.push({ variantId: "sample", name: "Item", unitPriceCents: 1000, quantity: 1 } as any);
      features.whatsappSeller = false;
    })), ForbiddenException);
    assert.equal(callbackExecuted, true);
    const prior = await tx.storefrontCart.findUniqueOrThrow({ where: { merchantId_sessionId: { merchantId: a, sessionId } } });
    assert.deepEqual(prior.items, []);
    await tx.$executeRawUnsafe("ROLLBACK TO SAVEPOINT cart_write");
    assert.equal(await tx.storefrontCart.count({ where: { merchantId: a, sessionId } }), 0);
    await assert.rejects(service.assertCanAcceptNewSales(a, now, { sessionId, channel: "storefront" }), ForbiddenException);
    await assert.rejects(checkout.execute({ merchant_id: b } as any, { serverChannel: "whatsapp" }), ForbiddenException);
    await service.assertCanAcceptNewSales(b, now, { sessionId });
    features.whatsappSeller = enabled;
    const update = (status: string) => tx.merchantBillingSubscription.update({
      where: { merchantId: a }, data: { status, trialEndsAt: now },
    });
    await update("trialing");
    await service.assertCanAcceptNewSales(a, new Date(+now - 1), wa);
    await assert.rejects(service.assertCanAcceptNewSales(a, now, wa), ForbiddenException);
    await update("starter");
    await assert.rejects(service.assertCanAcceptNewSales(branch, now, wa), ForbiddenException);
    await service.assertCanAcceptNewSales(b, now, wa);

    // An approved payment still belongs to its store even after subscription expiry.
    for (const merchantId of [a, b]) {
      const externalOrderId = sessionId;
      await tx.completedOrder.create({ data: { merchantId, sessionId, externalOrderId,
        orderTotal: 10, currency: "BRL", status: "approved", completedAt: now } });
      for (let i = 0; i < 2; i++) {
        const recorded = await service.recordCompletedOrder({ merchantId, externalOrderId, completedAt: now }, tx);
        assert.equal(recorded.usedOrders, 1);
      }
    }
    await update("active");
    assert.equal((await service.assertCanAcceptNewSales(a, now, wa)).usedOrders, 1);
    assert.equal((await service.assertCanAcceptNewSales(branch, now, wa)).usedOrders, 0);
    throw rollback;
  }, { timeout: 20000 }), (error: unknown) => { if (error !== rollback) throw error; return true; });
  assert.equal(await prisma.merchant.count({ where: { id: { in: [a, b, branch] } } }), 0);
});
