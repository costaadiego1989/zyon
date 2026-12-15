import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { digitalGrantAvailable } from "./digital-access.policy.js";
import { DigitalAccessReader } from "./digital-access.reader.js";
import { DigitalDownloadLinkService } from "../notifications/domain/services/digital-download-link.service.js";
import { BuyerDigitalAccessController } from "../buyer-account/presentation/http/buyer-digital-access.controller.js";
import { EmbedCheckoutController, EmbedCheckoutGuardHelper } from "../embed/presentation/http/embed-checkout.controller.js";
import { embedCheckoutSessionId } from "../embed/domain/embed-checkout-session.js";
const grant = () => ({ id: "grant", merchantId: "store", variantId: "variant", productName: "Guia", status: "active",
  expiresAt: new Date(Date.now() + 3600000), order: { status: "paid", externalOrderId: "external" },
  payment: { status: "approved", amountCents: 1099, approvedAmountCents: 1099 } });
const links = new DigitalDownloadLinkService("a".repeat(40), "https://api.example.com");
test("digital access requires active, unexpired, fully paid order without completed refund", async () => {
  const db = { return: { findFirst: async () => null } } as any;
  assert.equal(await digitalGrantAvailable(db, grant()), true);
  for (const change of [
    { status: "revoked" }, { expiresAt: new Date(0) }, { order: { status: "cancelled", externalOrderId: "external" } },
    { payment: { status: "pending", amountCents: 1099, approvedAmountCents: 1099 } },
    { payment: { status: "approved", amountCents: 1099, approvedAmountCents: 1000 } },
  ]) assert.equal(await digitalGrantAvailable(db, { ...grant(), ...change }), false);
  assert.equal(await digitalGrantAvailable({ return: { findFirst: async () => ({ id: "refund" }) } } as any, grant()), false);
});
test("buyer lookup binds identity, merchant and order before reading any grants", async () => {
  let grantsRead = false;
  const reader = new DigitalAccessReader({ completedOrder: { findFirst: async (query: any) => {
    assert.deepEqual(query.where, { merchantId: "store", externalOrderId: "external", session: { globalUserId: "buyer" } });
    return null;
  } }, digitalEntitlement: { findMany: async () => { grantsRead = true; return []; } } } as any, links);
  await assert.rejects(reader.forBuyer({ globalUserId: "buyer", merchantId: "store", orderId: "external" }), /digital_order_not_found/);
  assert.equal(grantsRead, false);
});
test("buyer receives only signed download links, with no original asset URL or customer details", async () => {
  const entry = { ...grant(), downloadUrl: "https://private.example.com/asset.pdf", buyerEmail: "private@example.com" };
  const reader = new DigitalAccessReader({ completedOrder: { findFirst: async () => ({ id: "order" }) },
    digitalEntitlement: { findMany: async (query: any) => { assert.deepEqual(query.where, { merchantId: "store", orderId: "order" }); return [entry]; } },
    return: { findFirst: async () => null } } as any, links);
  const result = await reader.forBuyer({ globalUserId: "buyer", merchantId: "store", orderId: "external" });
  assert.equal(result.products[0].status, "available");
  assert.equal(links.verify(new URL(result.products[0].url!).searchParams.get("token")).id, "grant");
  assert.equal(JSON.stringify(result).includes("private.example"), false);
  assert.equal(JSON.stringify(result).includes("private@example"), false);
});
test("expired and revoked grants never expose links", async () => {
  const reader = new DigitalAccessReader({ completedOrder: { findFirst: async () => ({ id: "order" }) },
    digitalEntitlement: { findMany: async () => [{ ...grant(), expiresAt: new Date(0) }, { ...grant(), status: "revoked" }] },
    return: { findFirst: async () => null } } as any, links);
  const result = await reader.forBuyer({ globalUserId: "buyer", merchantId: "store", orderId: "external" });
  assert.deepEqual(result.products.map(product => [product.status, product.url]), [["expired", undefined], ["unavailable", undefined]]);
});
test("checkout payment lookup includes exact session and merchant, pending payment exposes no links", async () => {
  const reader = new DigitalAccessReader({ paymentIntent: { findFirst: async (query: any) => {
    assert.deepEqual(query.where, { id: "payment", merchantId: "store", sessionId: "session" });
    return { status: "pending", providerPaymentId: "provider" };
  } }, completedOrder: { findFirst: async () => { throw new Error("must_not_read_order"); } } } as any, links);
  assert.deepEqual(await reader.forCheckout({ merchantId: "store", sessionId: "session", paymentIntentId: "payment" }), { products: [] });
});
test("approved checkout grants remain bound to exact order and payment", async () => {
  const reader = new DigitalAccessReader({ paymentIntent: { findFirst: async () => ({ status: "approved", providerPaymentId: "provider" }) },
    completedOrder: { findFirst: async (query: any) => {
      assert.deepEqual(query.where, { merchantId: "store", sessionId: "session", externalOrderId: "provider" }); return { id: "order" };
    } }, digitalEntitlement: { findMany: async (query: any) => {
      assert.deepEqual(query.where, { merchantId: "store", orderId: "order", paymentIntentId: "payment" }); return [grant()];
    } }, return: { findFirst: async () => null } } as any, links);
  assert.equal((await reader.forCheckout({ merchantId: "store", sessionId: "session", paymentIntentId: "payment" })).products.length, 1);
});
test("buyer controller rejects mismatched merchant and unauthenticated requests", async () => {
  const controller = new BuyerDigitalAccessController({ forBuyer: async () => { throw new Error("must_not_read"); } } as any);
  await assert.rejects(controller.list({}, "order", "store"), /missing_authenticated_buyer/);
  await assert.rejects(controller.list({ user: { globalUserId: "buyer", merchantId: "other" } }, "order", "store"), /buyer_merchant_mismatch/);
});
test("embed download route enforces token-bound session before reading paid access", async () => {
  const claims = { merchantId: "store", nonce: "embed-session" } as any;
  const sessionId = embedCheckoutSessionId(claims);
  let reads = 0;
  const controller = Object.create(EmbedCheckoutController.prototype) as EmbedCheckoutController;
  Object.assign(controller, { embedGuards: new EmbedCheckoutGuardHelper({ getSession: async () => ({ merchantId: "store" }) } as any),
    digitalAccess: { forCheckout: async (input: any) => { reads++; assert.deepEqual(input, { merchantId: "store", sessionId, paymentIntentId: "payment" }); return { products: [] }; } } });
  await assert.rejects(controller.digitalAccessFromEmbed({ embedClaims: claims }, "payment", "different-session"), /embed_checkout_session_binding_mismatch/);
  assert.equal(reads, 0);
  assert.deepEqual(await controller.digitalAccessFromEmbed({ embedClaims: claims }, "payment", sessionId), { products: [] });
  assert.equal(reads, 1);
});
