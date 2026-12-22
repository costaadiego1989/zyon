import { expect, test, vi } from "vitest";
import { checkoutSettingsEndpoints } from "./checkout-settings.js";

const idle = {
  storefront: { mode: "fixed", text: "Olá", revision: 7 },
  whatsapp: { mode: "legacy", revision: 0 },
  agent: { tone: "friendly" },
};
const settings = { merchantId: "store-a", idle, interventionPolicy: { idleSeconds: 240 } };
const updated = { ...settings, idle: { ...idle, whatsapp: { mode: "ai", tone: "direct", revision: 1 } } };
const patch = { idlePolicy: { channel: "whatsapp", expectedRevision: 0, mode: "ai", tone: "direct" } } as const;
const base = "https://api.example";
function response(body: unknown, etag?: string, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: etag ? { etag } : {} });
}

test("the first edit sends only the changed channel against the exact revision shown in the editor", async () => {
  const transport = vi.fn()
    .mockResolvedValueOnce(response(settings, 'W/"first"'))
    .mockResolvedValueOnce(response(updated, '"second"'))
    .mockResolvedValueOnce(response(updated, '"second"'));
  const api = checkoutSettingsEndpoints(base, transport);
  const loaded = await api.getCheckoutSettings();
  expect(loaded.idle).toEqual(idle);
  expect(loaded.etag).toBe('"first"');
  const saved = await api.patchCheckoutSettings(patch, loaded.etag);
  expect(transport.mock.calls.map(([, options]) => options.method)).toEqual(["GET", "PUT"]);
  const [path, request] = transport.mock.calls[1]!;
  expect(path).toBe(base + "/v1/checkout-settings");
  expect(new Headers(request.headers).get("if-match")).toBe('"first"');
  expect(new Headers(request.headers).get("idempotency-key")).toBeTruthy();
  expect(JSON.parse(request.body)).toEqual(patch);
  expect(saved).toEqual({ ...updated, etag: '"second"' });
  expect(await api.getCheckoutSettings()).toEqual(saved);
});

test("a conflict preserves the pending channel, loaded values and server problem for the editor", async () => {
  const problem = { code: "precondition_failed", status: 412 };
  const transport = vi.fn().mockResolvedValueOnce(response(settings, '"first"'))
    .mockResolvedValueOnce(response(problem, undefined, 412));
  const api = checkoutSettingsEndpoints(base, transport);
  const loaded = await api.getCheckoutSettings();
  const draft = structuredClone(patch);
  await expect(api.patchCheckoutSettings(draft, loaded.etag)).rejects.toMatchObject({
    status: 412, responseBody: JSON.stringify(problem),
  });
  expect(draft).toEqual(patch);
  expect(loaded).toEqual({ ...settings, etag: '"first"' });
  expect(transport).toHaveBeenCalledTimes(2);
});

test("policy saves cannot substitute a wildcard or a new GET for a missing editor revision", async () => {
  const transport = vi.fn();
  const api = checkoutSettingsEndpoints(base, transport);
  for (const etag of [undefined, "", "*", "not-an-etag"]) {
    await expect(api.patchCheckoutSettings(patch, etag)).rejects.toThrow("checkout_settings_revision_required");
  }
  expect(transport).not.toHaveBeenCalled();
});

test("failed reads are reported without manufacturing channel defaults and can be retried", async () => {
  const transport = vi.fn().mockResolvedValueOnce(response({ code: "unavailable" }, undefined, 503))
    .mockResolvedValueOnce(response(settings, '"fresh"'));
  const api = checkoutSettingsEndpoints(base, transport);
  await expect(api.getCheckoutSettings()).rejects.toMatchObject({ status: 503 });
  expect(await api.getCheckoutSettings()).toEqual({ ...settings, etag: '"fresh"' });
  expect(transport.mock.calls.map(([, options]) => options.cache)).toEqual(["no-store", "no-store"]);
});
