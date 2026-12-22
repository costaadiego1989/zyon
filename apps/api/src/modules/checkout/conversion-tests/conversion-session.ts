import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createPrismaClient } from "../../../shared/persistence/prisma-client.js";
import type { TestContext } from "node:test";

export async function conversionSession(t: TestContext) {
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
  return { db, scope, where, cart };
}
