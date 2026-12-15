import test from "node:test";
import assert from "node:assert/strict";
import { deliveryFixture } from "./__tests__/delivery-quote.fixture.js";
import { SelectShippingMethodUseCase } from "./select-shipping-method.use-case.js";
import { checkoutShippingOption } from "../checkout-shipping-quote.js";
import { ShippingQuoteEntity } from "../../domain/entities/shipping-quote.entity.js";
import { InMemoryCheckoutRepository } from "../../../checkout/infrastructure/repositories/in-memory-checkout.repository.js";
import { CompleteOrderUseCase } from "../../../checkout/application/use-cases/complete-order.use-case.js";

async function setup() {
  const f = deliveryFixture();
  const repo = new InMemoryCheckoutRepository();
  const snap = await f.quote.execute(f.input);
  repo.saveSession({
    ...f.session,
    shippingOptions: snap.results.map((r) => checkoutShippingOption(snap, r)),
  });
  const select = new SelectShippingMethodUseCase(
    f.quotes,
    repo,
    f.prisma,
    f.quote
  );
  const choose = (carrier_key: string) =>
    select.execute({ ...f.input, quote_id: snap.id, carrier_key });
  return { ...f, repo, snap, choose };
}
for (const [key, price, eta, unit, strategy] of [
  ["own_delivery_flat", 850, 90, "minutes", "local_delivery"],
  ["pac", 1250, 4, "days", "carrier"],
] as const) {
  test(
    "ENT-05 completed order retains " + key + " with paid cents and ETA",
    async () => {
      const { repo, choose, input } = await setup();
      await choose(key);
      const order = new CompleteOrderUseCase(repo, repo, repo, repo);
      await order.execute({
        merchant_id: input.merchant_id,
        session_id: input.session_id,
        external_order_id: "external",
        currency: "BRL",
        order_total: 300 + price / 100,
      });
      const persisted = await repo.getCompletedOrder(
        input.merchant_id,
        input.session_id,
        "external"
      );
      assert.equal(persisted?.shippingCents, price);
      assert.equal(persisted?.lineItems?.[0].fulfillmentStrategy, strategy);
      assert.deepEqual(persisted?.lineItems?.[0].delivery, {
        carrierKey: key,
        estimatedValue: eta,
        estimatedUnit: unit,
      });
    }
  );
}
test("ENT-06 expired quote cannot populate checkout", async () => {
  const { quotes, snap, repo, input, choose } = await setup();
  await quotes.saveWithEvents(
    ShippingQuoteEntity.rehydrate({
      ...snap,
      expires_at: new Date(0).toISOString(),
    })
  );
  await assert.rejects(choose("pac"), /shipping_quote_expired/);
  assert.equal(
    (await repo.getSession(input.merchant_id, input.session_id))?.shipping,
    undefined
  );
});
