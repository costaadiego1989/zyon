import { it, expect, vi } from "vitest";
import { checkoutSettingsEndpoints } from "../../../api/endpoints/checkout-settings.js";
it("T40-query selected period, channel, strategy and feature with access errors", async () => {
  const f = vi.fn(
    async (_url: RequestInfo | URL) => new Response("{}", { status: 403 })
  );
  const api = checkoutSettingsEndpoints("https://api.example.test", f);
  const query = {
    from: "2026-10-01",
    to: "2026-10-31",
    channel: "whatsapp",
    strategy: "balanced",
    feature: "coupon",
  } as const;
  await expect(api.getCheckoutConversion("mine", query)).rejects.toMatchObject({
    status: 403,
  });
  const url = new URL(String(f.mock.calls[0]![0]));
  expect(url.pathname).toBe("/v1/merchants/mine/analytics/checkout-conversion");
  expect(Object.fromEntries(url.searchParams)).toEqual(query);
});
