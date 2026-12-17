import { parseCashbackForm, cashbackFormFromRules } from "./cashback/cashback-form.js";
import { parseWalletThreshold } from "./delivery/components/MelhorEnvioWalletPanel.js";
import { expect, it } from "vitest";
import { validWebhook, validDomain } from "./address-validation.js";
it("ZQA23 checks webhook before registration", () => {
  for (const value of ["invalid", "http://example.com", "https://user@example.com", "https://a..com"]) expect(validWebhook(value)).toBe(false);
  expect(validWebhook("https://example.com/events")).toBe(true);
});

it("ZQA25 validates domain labels and suffix", () => {
  for (const value of ["invalid", "https://example.com", "a..com", "-bad.com", "example.com/path"]) expect(validDomain(value)).toBe(false);
  expect(validDomain("Loja.Exemplo.com.br")).toBe(true);
});

it("ZQA27 checks wallet boundaries", () => {
  expect(["-1","0","0,001","50000,01",""].map(parseWalletThreshold)).toEqual([null,null,null,null,null]);
  expect(["0,01","50000"].map(parseWalletThreshold)).toEqual([1,5000000]);
});

it("ZQA29 draft rate error clears at the inclusive limit", () => {
  const form = cashbackFormFromRules(null);
  expect(parseCashbackForm({ ...form, earnRatePercent: "150" }, false).errors.earnRatePercent).toBeTruthy();
  expect(parseCashbackForm({ ...form, earnRatePercent: "100" }, false).errors.earnRatePercent).toBeUndefined();
});
