import test from "node:test";
import assert from "node:assert/strict";
import { deliveryFixture } from "./__tests__/delivery-quote.fixture.js";

test("ENT-03 carrier and eligible local option preserve independent price and ETA", async () => {
  const { quote, input } = deliveryFixture();
  const { results } = await quote.execute(input);
  assert.equal(results.length, 2);
  const carrier = results.find((r) => r.source === "melhor_envio");
  const own = results.find((r) => r.source === "own_delivery");
  assert.deepEqual([carrier?.price, carrier?.eta_days], [1250, 4]);
  assert.deepEqual(
    [own?.price, own?.estimated_value, own?.estimated_unit],
    [850, 90, "minutes"]
  );
});
test("ENT-04 carrier outage leaves only eligible local delivery", async () => {
  const { quote, input, config } = deliveryFixture(true);
  const result = await quote.execute(input);
  assert.deepEqual(
    result.results.map((r) => [r.carrier_key, r.price]),
    [["own_delivery_flat", 850]]
  );
  config.enabled = false;
  assert.deepEqual((await quote.execute(input)).results, []);
});
