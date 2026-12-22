import test from "node:test";
import assert from "node:assert/strict";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { createPrismaClient } from "../../../shared/persistence/prisma-client.js";
import { ConversionPreviewController } from "../../checkout-settings/presentation/http/conversion-preview.controller.js";
import { ConversionPreviewService } from "../application/services/conversion-preview.service.js";

import { getConversionPolicy } from "../../checkout-settings/domain/entities/checkout-settings.entity.js";
import { AuthenticateMerchantApiKeyService } from "../../integrations/application/authenticate-merchant-api-key.service.js";
import { AuthCookieService } from "../../auth/domain/services/auth-cookie.service.js";
import { JwtService } from "../../auth/domain/services/jwt.service.js";

test("T29-read access, own variant and server price only", async (t) => {
  const url = new URL(process.env.TEST_DATABASE_URL!);
  assert.equal(url.hostname, "127.0.0.1");
  const db = createPrismaClient(url.href);
  const merchantId = crypto.randomUUID(),
    variantId = crypto.randomUUID();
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
  t.after(async () => {
    await db.product.deleteMany({ where: { merchantId } });
    await db.$disconnect();
  });
  @Module({
    controllers: [ConversionPreviewController],
    providers: [
      {
        provide: ConversionPreviewService,
        useValue: new ConversionPreviewService(db, { evaluate: async () => undefined }),
      },
      { provide: AuthCookieService, useValue: {} },
      { provide: JwtService, useValue: {} },
      {
        provide: AuthenticateMerchantApiKeyService,
        useValue: {
          execute: (key: string) => ({
            merchantId: key === "foreign" ? "other" : merchantId,
            id: "id",
            environment: "test",
            scopes: key === "reader" || key === "foreign" ? ["configuration:read"] : [],
          }),
        },
      },
    ],
  })
  class App {}
  const app = await NestFactory.create(App, { logger: false, abortOnError: false });
  await app.listen(0, "127.0.0.1");
  t.after(() => app.close());
  const endpoint = (await app.getUrl()) + "/checkout-settings/conversion-preview";
  const post = (key: string, patch = {}) =>
    fetch(endpoint, {
      method: "POST",
      headers: { "x-aacp-api-key": key, "content-type": "application/json" },
      body: JSON.stringify({
        policy: getConversionPolicy({}, "storefront"),
        channel: "storefront",
        variantId,
        quantity: 2,
        price: 0,
        ...patch,
      }),
    });
  assert.equal((await post("denied")).status, 403);
  assert.equal((await post("foreign")).status, 400);
  assert.equal((await post("reader", { merchantId: "other" })).status, 400);
  assert.equal((await post("reader", { channel: "other" })).status, 400);
  assert.equal((await (await post("reader")).json()).totalCents, 6000);
});
