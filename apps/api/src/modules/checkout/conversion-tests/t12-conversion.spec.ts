import test from "node:test";
import assert from "node:assert/strict";
import { createPrismaClient } from "../../../shared/persistence/prisma-client.js";
import { ConversionCouponService } from "../application/services/conversion-coupon.service.js";

const input = {
  merchantId: "shop",
  sessionId: "s",
  channel: "storefront" as const,
  revision: "2",
  cart: { items: [], currency: "BRL" as const, total: 100 },
};
const action = { kind: "coupon" as const, code: "SAVE", offerId: "1", revision: "2", benefit: "Economize" };
for (const expired of [false, true]) {
  test(
    expired ? "T12-C68-expired coupon cannot reserve" : "T12-C34-confirmed discount comes from checkout command",
    async (t) => {
      const url = new URL(process.env.TEST_DATABASE_URL!);
      assert.equal(url.hostname, "127.0.0.1");
      const db = createPrismaClient(url.href);
      t.after(() => db.$disconnect());
      let calls = 0;
      const service = new ConversionCouponService({
        async executeForCheckoutInTransaction(tx, request) {
          calls++;
          assert.deepEqual(request, { merchant_id: "shop", session_id: "s", code: "SAVE", expectedVersion: 2 });
          assert.deepEqual(await tx.$queryRaw`SELECT 1 AS confirm`, [{ confirm: 1 }]);
          return { result: { discount_applied: 7.25, shipping_discount_applied: 0 } };
        },
      });
      const apply = db.$transaction((tx) =>
        service.apply(tx, input, {
          ...action,
          expiresAt: new Date(Date.now() + (expired ? -60000 : 60000)).toISOString(),
        })
      );
      if (expired) await assert.rejects(apply, /conversion_expired/);
      else assert.equal(await apply, 725);
      assert.equal(calls, expired ? 0 : 1);
    }
  );
}
