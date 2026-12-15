import test from "node:test";
import assert from "node:assert/strict";
import { UpdateDeliveryConfigUseCase } from "./update-delivery-config.use-case.js";
import { GetDeliveryConfigUseCase } from "./get-delivery-config.use-case.js";
import type { OwnDeliveryConfig } from "../../domain/ports/own-delivery-config.port.js";
import type { MerchantRepository } from "../../../merchant/domain/ports/merchant-repository.port.js";

function setup(originZip: string) {
  const merchantId = "store";
  let current: OwnDeliveryConfig | null = null;
  let carrier = false;
  const merchant = {
    getById: async () => ({ id: merchantId, melhorEnvioEnabled: carrier }),
    getRules: async () => ({ originZip }),
    updateMelhorEnvioEnabled: async (id: string, value: boolean) => {
      assert.equal(id, merchantId);
      carrier = value;
    },
  } as unknown as MerchantRepository;
  const own = {
    getByMerchantId: async () => current,
    save: async (value: OwnDeliveryConfig) => {
      current = value;
      return current;
    },
  };
  return {
    merchantId,
    update: new UpdateDeliveryConfigUseCase(own, merchant),
    read: new GetDeliveryConfigUseCase(own, merchant),
  };
}
test("ENT-01 partial saves preserve other delivery mode in all four states", async () => {
  const { merchantId, update, read } = setup("09010000");
  for (const enabled of [true, false]) {
    for (const melhorEnvioEnabled of [true, false]) {
      await update.execute({
        merchantId,
        ownDelivery: { enabled, mode: "flat", flatPriceCents: 850 },
      });
      await update.execute({ merchantId, melhorEnvioEnabled });
      let config = await read.execute({ merchantId });
      assert.equal(config.ownDelivery.enabled, enabled);
      assert.equal(config.ownDelivery.flatPriceCents, 850);
      assert.equal(config.melhorEnvioEnabled, melhorEnvioEnabled);
      await update.execute({ merchantId, ownDelivery: { enabled: !enabled } });
      config = await read.execute({ merchantId });
      assert.equal(config.melhorEnvioEnabled, melhorEnvioEnabled);
      assert.equal(config.ownDelivery.enabled, !enabled);
      assert.equal(config.ownDelivery.flatPriceCents, 850);
    }
  }
});
test("ENT-01 invalid origin leaves both modes untouched", async () => {
  const { merchantId, update, read } = setup("");
  await assert.rejects(
    update.execute({
      merchantId,
      melhorEnvioEnabled: true,
      ownDelivery: { enabled: true, mode: "flat", flatPriceCents: 850 },
    }),
    /shipping_origin_zip_required/
  );
  const saved = await read.execute({ merchantId });
  assert.equal(saved.ownDelivery.enabled, false);
  assert.equal(saved.melhorEnvioEnabled, false);
});
