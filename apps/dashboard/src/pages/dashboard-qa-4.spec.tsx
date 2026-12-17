import { expect, it } from "vitest";
import { validWebhook } from "./address-validation.js";
it("ZQA23 checks webhook before registration", () => {
  for (const value of ["invalid", "http://example.com", "https://user@example.com", "https://a..com"]) expect(validWebhook(value)).toBe(false);
  expect(validWebhook("https://example.com/events")).toBe(true);
});
