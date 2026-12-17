import test from "node:test";
import assert from "node:assert/strict";
import { ShippingWalletService } from "./application/shipping-wallet.service.js";
test("ZQA26 invalid thresholds rejected before storage", async () => {
  const wallet = Object.create(ShippingWalletService.prototype) as ShippingWalletService;
  for (const thresholdCents of [-1, 0, 5000001]) {
    await assert.rejects(wallet.configure("m", { enabled: true, emailEnabled: false, thresholdCents }), /wallet_alert_settings_invalid/);
  }
});
