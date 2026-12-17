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
