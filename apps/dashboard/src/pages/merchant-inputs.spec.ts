import { expect, it } from "vitest";
import { validDomain, validWebhook } from "./address-validation.js";
import { parseWalletThreshold } from "./delivery/components/MelhorEnvioWalletPanel.js";

it("blocks malformed domains, local webhooks and negative alert values", () => {
  for (const endpoint of ["localhost", "https://localhost", "https://app.localhost./hook", "https://127.0.0.1", "example.com"]) {
    expect(validWebhook(endpoint)).toBe(false);
  }
  expect(validDomain("minha loja.com.br")).toBe(false);
  expect(parseWalletThreshold("-1,00")).toBeNull();
  expect(parseWalletThreshold("0,01")).toBe(1);
});
