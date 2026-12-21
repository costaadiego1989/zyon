import { CHECKOUT_EXPERIENCE_CONFIG } from "../domain/checkout-experience.config.js";
import { Module, type Type } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { EmbedTokenService, type EmbedTokenClaims } from "../../embed/domain/embed-token.service.js";
import { embedCheckoutSessionId } from "../../embed/domain/embed-checkout-session.js";
import { EmbedCheckoutGuardHelper } from "../../embed/presentation/http/embed-checkout.controller.js";
import { CHECKOUT_REPOSITORY } from "../domain/ports/checkout-repository.port.js";
import { CheckoutConversionService } from "../application/services/checkout-conversion.service.js";
import { ConversionResponseService } from "../application/services/conversion-response.service.js";
import { createPrismaClient } from "../../../shared/persistence/prisma-client.js";
import { PRISMA_CLIENT } from "../../../shared/persistence/persistence.module.js";
import { toCheckoutSession } from "../domain/services/checkout-session-projection.js";
import {ConversionEventsService} from "../application/services/conversion-events.service.js";
import type { ConversionView } from "@zyon/shared-types";

export async function http(t: TestContext, controller: Type, view: (input: import("../application/services/conversion-snapshot.service.js").ConversionInput) => ConversionView | undefined,suffix="") {
  const url = new URL(process.env.TEST_DATABASE_URL!);
  assert.equal(url.hostname, "127.0.0.1");
  const db = createPrismaClient(url.href);
  const tokens = new EmbedTokenService({ value: Buffer.from(randomUUID()) });
  const now = Math.floor(Date.now() / 1000);
  const claims: EmbedTokenClaims = {
    typ: "aacp_embed_v1",
    issuedAtUnix: now,
    expiresAtUnix: now + 300,
    allowedOrigin: "https://shop.test",
    merchantId: randomUUID(),
    nonce: randomUUID(),
    scopes: ["checkout:start", "offers:apply", "coupons:apply"],
  };
  const session_id = embedCheckoutSessionId(claims);
  const scope = { merchantId: claims.merchantId, sessionId: session_id };
  const where = { merchantId_sessionId: scope };
  await db.checkoutSession.create({
    data: {
      ...scope,
      globalUserId: "buyer",
      conversationId: "c",
      cart: { currency: "BRL", items: [], total: 10 },
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  });
  t.after(async () => {
    await db.checkoutSession.delete({ where });
    await db.$disconnect();
  });
  const evaluator = { evaluate: async (input: import("../application/services/conversion-snapshot.service.js").ConversionInput) => view(input) };
  const getSession = t.mock.fn(async (merchantId: string, sessionId: string) =>
    toCheckoutSession(
      await db.checkoutSession.findUniqueOrThrow({ where: { merchantId_sessionId: { merchantId, sessionId } } })
    )
  );
  const service = new ConversionResponseService(db, evaluator, {
    async lock() {},
    async accept(tx) {
      await tx.checkoutSession.update({
        where,
        data: { version: { increment: 1 }, cart: { currency: "BRL", items: [], total: 10, currentDiscount: 2 } },
      });
    },
  });
  @Module({
    controllers: [controller],
    providers: [
      EmbedCheckoutGuardHelper,
      { provide: CHECKOUT_EXPERIENCE_CONFIG, useValue: { platformFeeBrl: 1.5 } },
      { provide: CHECKOUT_REPOSITORY, useValue: { getSession } },
      { provide: EmbedTokenService, useValue: tokens },
      { provide: CheckoutConversionService, useValue: evaluator },
      { provide: ConversionResponseService, useValue: service },
      { provide: PRISMA_CLIENT, useValue: db },
      {provide:ConversionEventsService,useValue:new ConversionEventsService(db)},
    ],
  })
  class HttpApp {}
  const app = await NestFactory.create(HttpApp, { logger: false, abortOnError: false });
  await app.listen(0, "127.0.0.1");
  t.after(() => app.close());
  const base = (await app.getUrl()) + "/embed/checkout/conversion"+suffix;
  const request = (body?: unknown, token = claims, query = "") =>
    fetch(base + (body ? "" : "?session_id=" + session_id + query), {
      method: body ? "POST" : "GET",
      headers: {
        origin: claims.allowedOrigin!,
        authorization: "Bearer " + tokens.sign(token),
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    });
  return { db,request, claims, getSession, session_id, scope, service, tokens };
}
