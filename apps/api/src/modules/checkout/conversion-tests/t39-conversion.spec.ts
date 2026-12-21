import test from "node:test";
import assert from "node:assert/strict";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { AnalyticsController } from "../../store-analytics/presentation/http/analytics.controller.js";
import { GetCheckoutConversionUseCase } from "../../store-analytics/application/use-cases/get-checkout-conversion.use-case.js";
import { AuthCookieService } from "../../auth/domain/services/auth-cookie.service.js";
import { JwtService } from "../../auth/domain/services/jwt.service.js";
import { PRISMA_CLIENT } from "../../../shared/persistence/persistence.module.js";
import { GetDashboardMetricsUseCase } from "../../store-analytics/application/use-cases/get-dashboard-metrics.use-case.js";
import { GetProductPerformanceUseCase } from "../../store-analytics/application/use-cases/get-product-performance.use-case.js";
import { GetProductAnalyticsUseCase } from "../../store-analytics/application/use-cases/get-product-analytics.use-case.js";
import { GetOfferRoiUseCase } from "../../store-analytics/application/use-cases/get-offer-roi.use-case.js";
import { GetPaymentMetricsUseCase } from "../../store-analytics/application/use-cases/get-payment-metrics.use-case.js";
import { GetCustomerMetricsUseCase } from "../../store-analytics/application/use-cases/get-customer-metrics.use-case.js";
test("T39-C55-same protected query for summary and detail", async (t) => {
  const merchant = {
    findUnique: async () => ({
      plan: "BOTH",
      businessMode: "products",
      businessModeSelectedAt: new Date(),
      businessModeNeedsReview: false,
    }),
  };
  const conversion = t.mock.fn(async (_id: string, _query: unknown) => [
    {
      sessionId: "s",
      stage: "cart" as const,
      orders: [],
      events: [],
      exposed: ["x"],
      accepted: ["x"],
      declined: [],
    },
  ]);
  @Module({
    controllers: [AnalyticsController],
    providers: [
      { provide: GetDashboardMetricsUseCase, useValue: {} },
      { provide: GetProductPerformanceUseCase, useValue: {} },
      { provide: GetProductAnalyticsUseCase, useValue: {} },
      { provide: GetOfferRoiUseCase, useValue: {} },
      { provide: GetPaymentMetricsUseCase, useValue: {} },
      { provide: GetCustomerMetricsUseCase, useValue: {} },
      {
        provide: PRISMA_CLIENT,
        useValue: {
          merchant,
          $transaction: (fn: (tx: unknown) => unknown) => fn({ merchant }),
        },
      },
      {
        provide: JwtService,
        useValue: {
          authenticate: (role: string) => ({
            role,
            merchantId: "mine",
            userId: "u",
            email: "user@example.org",
          }),
        },
      },
      { provide: AuthCookieService, useValue: { read: () => null } },
      {
        provide: GetCheckoutConversionUseCase,
        useValue: new GetCheckoutConversionUseCase({ conversion }),
      },
    ],
  })
  class Fixture {}
  const app = await NestFactory.create(Fixture, {
    logger: false,
    abortOnError: false,
  });
  await app.listen(0, "127.0.0.1");
  t.after(() => app.close());
  const root = await app.getUrl();
  const get = (mid = "mine", role = "owner", extra = "") =>
    fetch(
      root +
        "/merchants/" +
        mid +
        "/analytics/checkout-conversion?from=2026-12-01&to=2026-12-02&channel=storefront" +
        extra,
      { headers: { authorization: "Bearer " + role } }
    );
  assert.equal((await get("other")).status, 403);
  assert.equal((await get("mine", "staff")).status, 403);
  assert.equal((await get("mine", "owner", "&strategy=invalid")).status, 400);
  assert.equal(conversion.mock.callCount(), 0);
  const summary = await (await get()).json();
  assert.equal(summary.acceptanceRate, 1);
  assert.deepEqual(await (await get()).json(), summary);
  assert.deepEqual(conversion.mock.calls[0].arguments, [
    "mine",
    {
      from: new Date("2026-12-01T03:00Z"),
      to: new Date("2026-12-03T03:00Z"),
      channel: "storefront",
    },
  ]);
});
