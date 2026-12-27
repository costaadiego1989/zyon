import "reflect-metadata";
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { ForbiddenException } from "@nestjs/common";
import { ConfirmServiceAppointmentUseCase } from "../src/modules/checkout/application/confirm-service-appointment.use-case.js";
import { orderQuotaNoticeContent } from "../src/modules/payment/domain/services/order-quota-notice.policy.js";
import { FREE_TRIAL_DAYS } from "@zyon/shared-types";
import { GetBillingSubscriptionUseCase } from "../src/modules/payment/application/payment-platform/billing/get-billing-subscription.use-case.js";
import { OrderQuotaService } from "../src/modules/payment/application/services/order-quota.service.js";
import { CheckoutWhatsAppConversationAdapter } from "../src/modules/whatsapp-channel/infrastructure/adapters/checkout-whatsapp-conversation.adapter.js";
import { ConfigureWhatsAppUseCase } from "../src/modules/whatsapp-channel/application/use-cases/configure-whatsapp.use-case.js";
import { OPTIONAL_DEPS_METADATA, SELF_DECLARED_DEPS_METADATA } from "@nestjs/common/constants.js";

test("Nest must inject the sales guard for channel activation and conversation", () => {
  for (const target of [ConfigureWhatsAppUseCase, CheckoutWhatsAppConversationAdapter]) {
    const params = Reflect.getMetadata(SELF_DECLARED_DEPS_METADATA, target) ?? [];
    const sales = params.find((p: { param: unknown }) => p.param === OrderQuotaService);
    assert.ok(sales);
    assert.equal((Reflect.getMetadata(OPTIONAL_DEPS_METADATA, target) ?? []).includes(sales.index), false);
  }
});

test("on-site service payment requires a fresh admission, while an existing confirmation can be read", async () => {
  const merchantId = "shop", sessionId = "session", globalUserId = "buyer";
  const buyer = { merchantId, sessionId, globalUserId, origin: "storefront" as const };
  const command = { commandId: "command", cartFingerprint: "a".repeat(64) };
  let replay = false, checks = 0;
  const requestFingerprint = createHash("sha256").update(JSON.stringify(["service-checkout-confirm-v1",
    merchantId, sessionId, globalUserId, buyer.origin, command.cartFingerprint])).digest("hex");
  const tx = {
    $queryRaw: async () => [{ id: merchantId }],
    checkoutSession: { findUnique: async () => buyer },
    completedOrder: { findFirst: async () => null },
    appointmentAudit: { findUnique: async () => replay ? { action: "checkout_confirm", after: {
      requestFingerprint, checkoutSessionId: sessionId, cartFingerprint: command.cartFingerprint, appointmentIds: ["existing"],
    } } : null },
    serviceAppointment: { findMany: async () => [{ id: "existing" }] },
  };
  const sales = { assertCanAcceptNewSales: async (id: string, now: Date, scope: any, writer: unknown) => {
    assert.equal(id, merchantId);
    assert.equal(writer, tx);
    assert.ok(now instanceof Date);
    assert.deepEqual(scope, { channel: buyer.origin, sessionId });
    checks++;
    throw new ForbiddenException({ code: "merchant_sales_suspended" });
  } };
  const useCase = new ConfirmServiceAppointmentUseCase({ $transaction: (run: any) => run(tx) } as any, sales as any);
  await assert.rejects(useCase.execute(buyer, command), ForbiddenException);
  await assert.rejects(useCase.executeFromEmbed({ merchantId, sessionId, scope: "appointments:confirm",
    allowedOrigin: "https://example.test", expiresAtUnix: Math.floor(Date.now() / 1000) + 600 }, command), ForbiddenException);
  replay = true;
  assert.equal((await useCase.execute(buyer, command)).replayed, true);
  assert.equal(checks, 2);
});

test("billing entry uses the advertised seven days and a suspended store does not advertise WhatsApp sales", async () => {
  assert.equal(FREE_TRIAL_DAYS, 7);
  let received: number | undefined;
  const repository = { getOrCreateTrial: async (merchantId: string, days: number) => {
    received = days;
    return { merchantId, status: "past_due", planKey: "starter179" };
  } };
  const billing = new GetBillingSubscriptionUseCase(repository as any);
  Object.assign(billing, { orderQuota: { getSnapshot: async () => ({ canAcceptOrders: false }) } });
  assert.equal((await billing.execute("shop")).features.whatsappSeller, false);
  assert.equal(received, 7);
});

test("both 100-order tiers direct merchants to Growth without promising immediate reopening", () => {
  for (const plan of ["starter", "starter179"]) {
    const notice = orderQuotaNoticeContent("suspended", { plan, limit: 100, usedOrders: 101 } as any);
    assert.match(notice.body, /Growth/);
    assert.doesNotMatch(notice.body, /imediatamente|Assine o plano Starter/);
  }
});

test("an admitted Pix can be retrieved after the block but a different key cannot create another charge", async () => {
  const { CreatePaymentIntentUseCase } = await import("../src/modules/payment/application/create-payment-intent.use-case.js");
  const { InMemoryCheckoutRepository } = await import("../src/modules/checkout/infrastructure/repositories/in-memory-checkout.repository.js");
  const { checkoutSession } = await import("../src/modules/checkout/__tests__/checkout-test-fixtures.js");
  const { InMemoryPaymentRepository } = await import("../src/modules/payment/infrastructure/in-memory-payment.repository.js");
  const { FakePaymentProvider } = await import("../src/modules/payment/infrastructure/fake-payment-provider.js");
  const checkout = new InMemoryCheckoutRepository();
  await checkout.saveSession(checkoutSession({ customer: { email: "qa@example.test", asaasCustomerId: "qa" } }));
  const payments = new InMemoryPaymentRepository(checkout);
  const useCase = new CreatePaymentIntentUseCase(checkout, checkout, payments, new FakePaymentProvider());
  let checks = 0;
  Object.assign(useCase, {
    prisma: {
      checkoutSession: { findUnique: ({ where }: any) =>
        checkout.getSession(where.merchantId_sessionId.merchantId, where.merchantId_sessionId.sessionId) },
      crossStoreLineItem: { findFirst: async () => null },
      productVariant: { findMany: async () => [] },
    },
    orderQuota: { assertCanAcceptNewSales: async (merchant: string, _now: Date, origin: any) => {
      assert.equal(merchant, "mrc_1");
      assert.deepEqual(origin, { sessionId: "chk_1" });
      if (++checks > 1) throw new ForbiddenException({ code: "merchant_sales_suspended" });
    } },
  });
  const body = { merchant_id: "mrc_1", session_id: "chk_1", idempotency_key: "original" };
  const before = await useCase.execute(body);
  assert.equal((await useCase.execute(body)).id, before.id);
  await assert.rejects(useCase.execute({ ...body, idempotency_key: "changed" }), ForbiddenException);
  assert.equal(checks, 2);
  assert.equal((await payments.listForSession("mrc_1", "chk_1")).length, 1);
});

test("a scheduled cancellation stays active past the date until the provider confirms cancellation", async () => {
  const { ReconcileScheduledSubscriptionCancellationsUseCase } = await import(
    "../src/modules/payment/application/payment-platform/billing/reconcile-scheduled-subscription-cancellations.use-case.js");
  const { salesRestriction } = await import("../src/modules/payment/domain/billing-plans.js");
  const now = new Date("2026-11-20T00:00:01Z");
  const row = { merchantId: "shop", asaasSubscriptionId: "example", status: "active" as const,
    cancelAtPeriodEnd: true, currentPeriodEnd: "2026-11-20T00:00:00Z" };
  const repository = {
    listBillingCancellationsNeedingProviderSuspend: async () => [],
    listDueBillingCancellations: async () => [row],
    saveBilling: async (patch: any) => { assert.equal(patch.merchantId, row.merchantId); Object.assign(row, patch); },
  };
  let accepted = false;
  const provider = { cancelSubscription: async (id: string) => {
    assert.equal(id, row.asaasSubscriptionId);
    if (!accepted) throw new Error("unconfirmed");
  } };
  const job = new ReconcileScheduledSubscriptionCancellationsUseCase(repository as any, provider as any);
  assert.equal(salesRestriction(row, now), undefined);
  assert.equal((await job.execute({ now })).failed, 1);
  assert.equal(salesRestriction(row, now), undefined);
  accepted = true;
  assert.equal((await job.execute({ now })).finalized, 1);
  assert.equal(salesRestriction(row, now), "subscription_required");
});
