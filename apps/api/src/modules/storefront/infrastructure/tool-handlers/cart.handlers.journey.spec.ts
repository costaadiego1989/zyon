import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { PrismaClient } from "@prisma/client";
import { InMemoryDomainEventBus } from "../../../../shared/events/in-memory-domain-event-bus.js";
import { withWhatsAppExecution } from "../../../../shared/whatsapp/whatsapp-automation-context.js";
import { journeyDatabase } from "../../../checkout/__tests__/journey-database.js";
import { JourneyProjector } from "../../../checkout/infrastructure/jobs/journey-projector.js";
import { PrismaStorefrontCartRepository } from "../repositories/prisma-storefront-cart.repository.js";
import { createCartHandlers } from "./cart.handlers.js";

const merchantId = "store-a", sessionId = "cart-a";
const product = { id: "p", type: "service", metadata: {}, name: "Service",
  variants: [{ id: "v", sku: "SKU", basePriceInCents: 1200 }] };

async function setup(t: TestContext) {
  const { prisma, sql } = await journeyDatabase(t);
  // Stub catalog data only. The cart, locks, outbox and projector use PostgreSQL.
  const db = prisma.$extends({ query: { productVariant: {
    findFirst: async () => ({ productId: product.id, product, price: product.variants[0], stock: [] }) as never,
  } } }) as unknown as PrismaClient;
  const cartRepo = new PrismaStorefrontCartRepository(db);
  const handlers = createCartHandlers({ cartRepo, productRepo: { search: async () => ({ products: [product] }),
    findById: async () => product }, loadCrossSellConfig: async () => ({ enabled: false }),
    prisma: { productVariant: db.productVariant, checkoutSetting: { findUnique: async () => null },
      productPrice: { findMany: async () => [{ variantId: "v", basePriceInCents: 1200, variant: { productId: "p", product } }] } },
  } as never, { merchantId, sessionId });
  const projector = new JourneyProjector(prisma, new InMemoryDomainEventBus());
  const add = () => handlers.addItemToCart({ variantId: "v", quantity: 1 });
  const stages = async () => (await prisma.salesJourneyEvent.findMany({ orderBy: { sequence: "asc" } })).map(row => row.stage);
  return { handlers, add, prisma, sql, stages, cartRepo, project: () => projector.apply(merchantId) };
}

test("accepted cart addition survives repeated delivery exactly once and a clear ends recovery eligibility", async t => {
  const f = await setup(t);
  await f.add();
  await f.project();
  await f.project();
  const first = await f.prisma.salesJourney.findFirstOrThrow();
  assert.equal(first.entryChannel, "storefront");
  assert.ok(first.cartAddedAt);
  assert.equal(first.productViewedAt, null);
  assert.deepEqual(await f.stages(), ["cart_added"]);
  await f.handlers.clearCart({ cartId: sessionId });
  await f.handlers.clearCart({ cartId: sessionId });
  await f.project();
  assert.deepEqual(await f.stages(), ["cart_added", "cart_cleared"]);
  assert.deepEqual((await f.prisma.storefrontCart.findFirstOrThrow()).items, []);
  assert.deepEqual((await f.prisma.salesJourney.findFirstOrThrow()).cartAddedAt, first.cartAddedAt);
});

test("quantity reductions and last-line removals follow persisted deltas only", async t => {
  const f = await setup(t);
  await f.add();
  await f.add();
  await f.cartRepo.updateItemQuantity(merchantId, sessionId, "v", 1);
  await f.cartRepo.updateItemQuantity(merchantId, sessionId, "v", 1);
  await f.handlers.removeCartItem({ cartId: sessionId, variantId: "v" });
  assert.deepEqual(await f.stages(), ["cart_added", "cart_added", "cart_removed", "cart_cleared"]);
  assert.deepEqual((await f.prisma.storefrontCart.findFirstOrThrow()).items, []);
  await f.project();
  assert.equal(await f.prisma.salesJourney.count({ where: { cartAddedAt: { not: null } } }), 1);
});

test("a refused mutation and a failed publication cannot create items or eligibility", async t => {
  const f = await setup(t);
  await assert.rejects(f.handlers.addItemToCart({ variantId: "v", quantity: 0 }), /cart_quantity_invalid/);
  assert.deepEqual(await f.stages(), []);
  await f.sql.query("ALTER TABLE sales_journey_events ADD CONSTRAINT fail_add CHECK (stage <> 'cart_added')");
  await assert.rejects(f.add(), /fail_add/);
  assert.equal(await f.prisma.storefrontCart.count(), 0);
  assert.equal(await f.prisma.outboxMessage.count(), 0);
});

test("native WhatsApp shopping does not require an intervening storefront page", async t => {
  const f = await setup(t);
  await withWhatsAppExecution({ authority: Object.freeze({ merchantId, conversationId: sessionId, inboxId: "inbox" }),
    admitEffect: async () => {}, admitDelivery: async () => {}, startRequest: async () => {} } as never, f.add);
  await f.project();
  const row = await f.prisma.salesJourney.findFirstOrThrow({ include: { bindings: true } });
  assert.deepEqual([row.entryChannel, row.checkoutStartedAt, row.productViewedAt], ["whatsapp", null, null]);
  assert.ok(row.cartAddedAt);
  assert.deepEqual(row.bindings.map(b => [b.sessionKind, b.sessionId]), [["cart", sessionId]]);
});
