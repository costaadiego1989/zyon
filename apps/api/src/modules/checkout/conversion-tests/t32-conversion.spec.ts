import test from "node:test";
import assert from "node:assert/strict";
import { conversionSession } from "./conversion-session.js";
import { ConversionEventsService } from "../application/services/conversion-events.service.js";
import { CheckoutConversionService } from "../application/services/checkout-conversion.service.js";
import { ConversionSnapshotService } from "../application/services/conversion-snapshot.service.js";
import { getConversionPolicy } from "../../checkout-settings/domain/entities/checkout-settings.entity.js";

test("T32-C76-concurrent events keep only approved identifiers", async (t) => {
  const { db, scope } = await conversionSession(t);
  const events = new ConversionEventsService(db);
  const clean = {
    channel: "storefront",
    strategy: "balanced",
    feature: "coupon",
    stage: "cart",
    offerId: "a".repeat(64),
  } as const;
  const data = {
    ...clean,
    phone: "5511911122222",
    email: "buyer@example.test",
    text: "message",
    code: "private coupon",
  };
  await Promise.all([
    events.record(scope, "conversion_exposed", data),
    events.record(scope, "conversion_exposed", data),
  ]);
  const rows = await db.checkoutEvent.findMany({ where: scope });
  assert.deepEqual(
    rows.map((r) => r.metadata),
    [clean]
  );
  await events.record(scope, "conversion_accepted", { ...data, offerId: "buyer@example.test" });
  assert.equal(await db.checkoutEvent.count({ where: scope }), 1);
});
test("T32-C77-checkout still displays payment when event storage fails", async (t) => {
  const { db, scope } = await conversionSession(t);
  const events = new ConversionEventsService(db);
  const policy = getConversionPolicy({}, "storefront");
  policy.features.payment = true;
  const service = new CheckoutConversionService(
    { get: async () => ({ conversion: { storefront: policy } }) },
    new ConversionSnapshotService(
      {
        quote: async () => ({
          payment: [{ method: "pix", label: "Pix" }],
          reviews: [],
          candidates: [],
          benefits: {},
        }),
      },
      { suggest: async () => [] }
    ),
    events
  );
  const input = {
    ...scope,
    channel: "storefront" as const,
    revision: "0",
    cart: { total: 10, items: [], currency: "BRL" as const },
  };
  assert.deepEqual((await service.evaluate(input))?.payment, ["Pix"]);
  assert.equal(await db.checkoutEvent.count({ where: { ...scope, eventName: "conversion_started" } }), 1);
  const unavailable = await service.evaluate({ ...input, sessionId: "missing" });
  assert.deepEqual(unavailable?.payment, ["Pix"]);
  assert.equal(await db.checkoutEvent.count({ where: { merchantId: scope.merchantId } }), 1);
});
