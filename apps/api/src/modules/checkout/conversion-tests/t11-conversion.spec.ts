import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createPrismaClient } from "../../../shared/persistence/prisma-client.js";
import { ConversionResponseService } from "../application/services/conversion-response.service.js";

async function fixture(t: TestContext, available = true) {
  const url = new URL(process.env.TEST_DATABASE_URL!);
  assert.equal(url.hostname, "127.0.0.1");
  const db = createPrismaClient(url.href);
  const scope = { merchantId: randomUUID(), sessionId: randomUUID() };
  const where = { merchantId_sessionId: scope };
  const cart = { currency: "BRL", items: [{ sku: "base", price: 10, quantity: 1 }], total: 10 };
  await db.checkoutSession.create({
    data: {
      ...scope,
      globalUserId: "buyer",
      conversationId: "c",
      cart,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  });
  t.after(async () => {
    await db.paymentIntent.deleteMany({ where: scope });
    await db.checkoutSession.delete({ where });
    await db.$disconnect();
  });
  const offer = {
    kind: "complement" as const,
    offerId: "offer",
    revision: "0",
    priceCents: 500,
    productId: "p",
    name: "item",
  };
  const service = new ConversionResponseService(
    db,
    {
      async evaluate() {
        return { strategy: "savings" as const, action: offer };
      },
    },
    {
      async lock() {},
      async accept(tx) {
        await tx.checkoutSession.update({
          where,
          data: {
            cart: { ...cart, total: 15, items: [...cart.items, { sku: "item", price: 5, quantity: 1 }] },
            version: { increment: 1 },
          },
        });
        if (!available) throw Error("out_of_stock");
      },
    }
  );
  const respond = (decision: "accept" | "decline" = "accept", revision = "0") =>
    service.respond({ ...scope, channel: "storefront", offerId: "offer", kind: "complement", decision, revision });
  return { db, scope, respond, read: () => db.checkoutSession.findUniqueOrThrow({ where }), cart };
}
test("T11-C19-confirm recalculated cart", async (t) => {
  const f = await fixture(t);
  assert.equal((await f.respond()).totalCents, 1500);
  assert.equal((await f.read()).version, 1);
});
test("T11-C20-refusal persists and overrides old accept", async (t) => {
  const f = await fixture(t);
  await f.respond("decline");
  await assert.rejects(f.respond(), /conversion_conflict/);
  assert.equal((await f.db.checkoutConversionDecision.findFirstOrThrow({ where: f.scope })).decision, "declined");
});
test("T11-C21-active charge freezes actions", async (t) => {
  const f = await fixture(t);
  await f.db.paymentIntent.create({
    data: {
      ...f.scope,
      id: randomUUID(),
      amountCents: 1000,
      currency: "BRL",
      method: "pix",
      status: "pending",
      idempotencyKey: "test",
    },
  });
  await assert.rejects(f.respond(), /conversion_charge/);
  assert.deepEqual((await f.read()).cart, f.cart);
});
test("T11-C66-concurrent responses commit once", async (t) => {
  const f = await fixture(t);
  const [a, b] = await Promise.all([f.respond(), f.respond()]);
  assert.deepEqual(a, b);
  assert.equal((await f.read()).version, 1);
  assert.equal(await f.db.checkoutConversionDecision.count({ where: f.scope }), 1);
});
test("T11-C67-stock rejection rolls back mutation", async (t) => {
  const f = await fixture(t, false);
  await assert.rejects(f.respond(), /out_of_stock/);
  assert.deepEqual((await f.read()).cart, f.cart);
  assert.equal(await f.db.checkoutConversionDecision.count({ where: f.scope }), 0);
});
test("T11-C75-decline or stale action leaves cart unchanged", async (t) => {
  const f = await fixture(t);
  await assert.rejects(f.respond("accept", "9"), /conversion_stale/);
  await f.respond("decline");
  assert.deepEqual((await f.read()).cart, f.cart);
});
