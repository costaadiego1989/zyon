import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { conversionSession } from "./conversion-session.js";
import { ConversionPricingService } from "../application/services/conversion-pricing.service.js";
import { ConversionSnapshotService } from "../application/services/conversion-snapshot.service.js";
import { CheckoutConversionService } from "../application/services/checkout-conversion.service.js";
import { ConversionResponseService } from "../application/services/conversion-response.service.js";
import { getConversionPolicy } from "../../checkout-settings/domain/entities/checkout-settings.entity.js";
import { conversionMessage } from "../../whatsapp-channel/application/services/whatsapp-conversion-message.js";

async function timedOffer(t: TestContext) {
  const { db, cart, scope } = await conversionSession(t);
  const policy = getConversionPolicy({}, "storefront");
  Object.assign(policy.features, { payment: true, complement: true, countdown: true });
  const endsAt = new Date(Date.now() + 3600000);
  const promo = await db.crossSellPromotion.create({
    data: {
      id: randomUUID(), merchantId: scope.merchantId, name: "Kit", trigger: { sku_in_cart: ["base"] },
      recommendedSkus: ["extra"], discountPercent: 20, maxDiscountPercent: 20,
      startsAt: new Date(0), endsAt,
    },
  });
  t.after(async () => { await db.crossSellPromotion.delete({ where: { id: promo.id } }); await db.$disconnect(); });
  const item = { sku: "extra", variant_id: randomUUID(), product_id: randomUUID(),
    name: "Guia", suggestion_id: randomUUID(), unit_price: 10, in_stock: true };
  const pricing = new ConversionPricingService(db,
    { getPaymentCapabilities: () => ({ pix: true }) } as never,
    { lockInTransaction: async () => {} } as never, {} as never, {
      rules: async () => ({ minimumMarginPercent: 0 }),
      lock: async () => {},
      crossSell: { quote: async () => ({
        sessionVersion: 0, basisHash: "basis",
        pricing: { targets: [{ promotionId: promo.id, promotionUpdatedAt: promo.updatedAt.toISOString() }],
          items: [{ variantId: item.variant_id, unitPriceCents: 800 }],
          payableMerchandiseCents: 1800, allocatedSavingsCents: 200 },
      }) },
    } as never);
  const evaluator = new CheckoutConversionService(
    { get: async () => ({ conversion: { storefront: policy, whatsapp: policy } }) },
    new ConversionSnapshotService(pricing, { suggest: async () => [item] })
  );
  const input = { ...scope, cart: { ...cart, items: cart.items.map(i => ({ ...i, name: "Base" })), currency: "BRL" as const }, revision: "0", channel: "storefront" as const };
  return { input, scope, evaluator, endsAt, db, promo, responses: new ConversionResponseService(db, evaluator, pricing) };
}

test("T22-C41-timed complement keeps its promotion deadline on both channels", async t => {
  const { evaluator, input, endsAt, db, promo } = await timedOffer(t);
  const first = await evaluator.evaluate(input);
  assert.equal(first?.action?.expiresAt, endsAt.toISOString());
  assert.equal(first?.countdown, true);
  const reopened = await evaluator.evaluate({ ...input, channel: "whatsapp" });
  assert.equal(reopened?.action?.expiresAt, endsAt.toISOString());
  const local = new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short",
  }).format(endsAt);
  assert.ok(conversionMessage(reopened!).text.includes(local + " (horário de Brasília)"));
  await db.crossSellPromotion.update({ where: { id: promo.id }, data: { endsAt: new Date(0) } });
  const expired = await evaluator.evaluate(input);
  assert.equal(expired?.action, undefined);
  assert.deepEqual(expired?.payment, ["Pix"]);
});

test("T11-C20-decline removes the offer on subsequent reads and leaves Pix available", async t => {
  const { scope, evaluator, responses, input } = await timedOffer(t);
  const first = await evaluator.evaluate(input);
  assert.equal(first?.action?.kind, "complement");
  await responses.respond({ ...scope, revision: "0", kind: "complement", channel: "storefront",
    decision: "decline", offerId: first!.action!.offerId });
  for (const channel of ["storefront", "whatsapp"] as const) {
    const next = await evaluator.evaluate({ ...input, channel });
    assert.equal(next?.action, undefined);
    assert.deepEqual(next?.payment, ["Pix"]);
  }
});
