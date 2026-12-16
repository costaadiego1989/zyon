import { HandleIncomingMessageUseCase } from "../../whatsapp-channel/application/use-cases/handle-incoming-message.use-case.js";
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { SubmitReviewUseCase } from "../application/use-cases/submit-review.use-case.js";
import { PostSaleReplyHandlerAdapter } from "../infrastructure/adapters/post-sale-reply-handler.adapter.js";
import { PrismaReviewRepository } from "../infrastructure/repositories/prisma-review.repository.js";

test("POS-04 duplicate and late replies keep one review per purchased item and order", async (t) => {
  const url = process.env.DASHBOARD_TEST_DATABASE_URL;
  if (
    !url ||
    !["localhost", "127.0.0.1"].includes(new URL(url).hostname) ||
    new URL(url).pathname !== "/dashboard_test"
  )
    throw Error("dashboard_local_postgres_required");
  const db = new PrismaClient({ datasources: { db: { url } } });
  const merchantId = randomUUID(),
    buyerId = randomUUID(),
    productId = randomUUID();
  t.after(async () => {
    try {
      await db.productReview.deleteMany({ where: { merchantId } });
      await db.completedOrder.deleteMany({ where: { merchantId } });
      await db.checkoutSession.deleteMany({ where: { merchantId } });
      await db.product.deleteMany({ where: { id: productId, merchantId } });
    } finally {
      await db.$disconnect();
    }
  });
  await db.product.create({
    data: { id: productId, merchantId, name: "Produto de teste POS-04" },
  });
  let events = 0;
  const make = () =>
    new PostSaleReplyHandlerAdapter(
      {} as never,
      new SubmitReviewUseCase(new PrismaReviewRepository(db), {
        publish: async () => {
          events++;
        },
      } as never),
      db
    );
  const reply = (orderId: string, rating: number) =>
    make().handleReviewReply({
      merchantId,
      buyerId,
      productId,
      orderId,
      rating,
      text: "Teste",
    });
  for (const orderId of ["first", "second"]) {
    const sessionId = randomUUID();
    await db.checkoutSession.create({
      data: {
        merchantId,
        sessionId,
        globalUserId: buyerId,
        conversationId: sessionId,
        cart: { items: [{ product_id: productId }, { product_id: productId }] },
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    await db.completedOrder.create({
      data: {
        merchantId,
        sessionId,
        externalOrderId: orderId,
        orderTotal: 10,
        currency: "BRL",
        completedAt: new Date(),
      },
    });
  }
  await Promise.all([reply("second", 5), reply("second", 5)]);
  // A scheduled review carries the order reference, without an individual SKU.
  const cleared: string[] = [];
  const responses: string[] = [];
  const context = { stage: "awaiting_review", buyerId, orderId: "first" };
  const incoming = new HandleIncomingMessageUseCase(
    {
      execute: async () => ({
        whatsappSession: {
          id: "wa-order",
          merchantId,
          postSaleContext: context,
        },
      }),
    } as never,
    {
      execute: async ({ text }: { text: string }) => responses.push(text),
    } as never,
    { clearPostSaleContext: async (id: string) => cleared.push(id) } as never,
    {} as never,
    make()
  );
  const message = {
    merchantId,
    deviceId: "test",
    fromNumber: "5511000000000",
    body: "3 Entrega no prazo",
    messageType: "text",
    timestamp: Date.now(),
  };
  await incoming.execute(message);
  assert.deepEqual(cleared, ["wa-order"]);
  assert.equal(responses.length, 1);
  assert.match(responses[0], /obrigado/i);
  const saved = await db.productReview.findFirstOrThrow({
    where: { merchantId, buyerId, productId, orderId: "first" },
  });
  assert.equal(saved.rating, 3);
  context.buyerId = randomUUID();
  await incoming.execute(message);
  assert.equal(responses.length, 2);
  assert.doesNotMatch(responses[1], /obrigado/i);
  assert.deepEqual(cleared, ["wa-order", "wa-order"]);
  assert.equal(
    await db.productReview.count({ where: { buyerId: context.buyerId } }),
    0
  );
  await reply("first", 3);
  await reply("second", 1);
  await make().handleReviewReply({
    merchantId,
    buyerId: randomUUID(),
    productId,
    orderId: "first",
    rating: 1,
    text: "Teste",
  });
  const rows = await new PrismaReviewRepository(db).list({
    merchantId,
    productId,
  });
  assert.equal(rows.total, 2);
  assert.deepEqual(
    Object.fromEntries(rows.items.map((r) => [r.orderId, r.rating])),
    { first: 3, second: 5 }
  );
  assert.equal(events, 2);
});
