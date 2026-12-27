/** @vitest-environment jsdom */
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { it, expect, vi, afterEach } from "vitest";
import { DashboardHttpError } from "../../api/http/error.js";
import type { MerchantProfile } from "../../api-client.js";
import { WhatsAppSellerPage } from "./WhatsAppSellerPage.js";
const previous = { status: "inactive", whatsappNumber: "5511999900111" };
const active = { ...previous, status: "active", enabled: true };
const api = {
  getWhatsAppConfig: vi.fn(),
  getWhatsAppOnboarding: async () => ({ configured: true, appId: "1" }),
  connectWhatsAppViaEmbeddedSignup: vi.fn(async () => active),
  getOrderDetail: vi.fn(),
};
const launch = vi.fn();
vi.mock("../../hooks/useApi.js", () => ({
  useApi: () => api,
  useApiInstance: () => api,
}));
vi.mock("./useWhatsAppUsage.js", () => ({
  useWhatsAppUsage: () => ({ data: null }),
}));
vi.mock("./embedded-signup.js", () => ({
  launchEmbeddedSignup: (...args: unknown[]) => launch(...args),
  loadFacebookSdk: async () => {},
  EmbeddedSignupProviderError: class extends Error {},
}));
vi.mock("../../components/Toast.js", () => ({ showToast: vi.fn() }));
let root: Root;
let host: HTMLElement;
async function mount(tab = "connection") {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  api.getWhatsAppConfig.mockResolvedValue(previous);
  history.replaceState({}, "", "/#whatsapp-seller?tab=" + tab);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <WhatsAppSellerPage
        apiBaseUrl=""
        me={{ id: "shop", role: "OWNER" } as MerchantProfile}
      />
    )
  );
}
async function click(text: string) {
  const button = Array.from(host.querySelectorAll("button")).find((el) =>
    el.textContent?.includes(text)
  )!;
  await act(async () => button.click());
}
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.clearAllMocks();
});
it("WPP-01 setup action before collapsible help", async () => {
  await mount();
  expect(
    host.querySelector(".whatsapp-seller__setup-action + details summary")
  ).toBeTruthy();
});
it("WPP-02 abort preserves prior connection without success", async () => {
  await mount();
  launch.mockImplementationOnce(
    (_, signal: AbortSignal) =>
      new Promise((_, reject) =>
        signal.addEventListener("abort", () => reject(Error("cancelada")))
      )
  );
  await click("Conectar WhatsApp");
  await click("Cancelar");
  expect(api.connectWhatsAppViaEmbeddedSignup).not.toHaveBeenCalled();
  expect(host.textContent).not.toContain("está pronto");
  expect(host.textContent).toContain("Conectar WhatsApp");
});
it("WPP-03 confirms persisted connection before success", async () => {
  await mount();
  launch.mockResolvedValueOnce({});
  api.getWhatsAppConfig.mockResolvedValueOnce(active);
  await click("Conectar WhatsApp");
  expect(api.getWhatsAppConfig).toHaveBeenCalledTimes(2);
  expect(host.textContent).toContain("WhatsApp Business ativo");
});
it("a refused sales permission directs the owner to the plan and does not retry signup", async () => {
  await mount();
  launch.mockResolvedValueOnce({});
  api.connectWhatsAppViaEmbeddedSignup.mockRejectedValueOnce(
    new DashboardHttpError(403, JSON.stringify({ code: "merchant_sales_suspended" }))
  );
  await click("Conectar WhatsApp");
  expect(host.textContent).toContain("Confira a assinatura");
  expect(host.textContent).not.toContain("Não recebemos a confirmação da Meta");
  expect(api.connectWhatsAppViaEmbeddedSignup).toHaveBeenCalledTimes(1);
});
it("WPP-08 failed confirmation does not replay signup", async () => {
  await mount();
  launch.mockResolvedValueOnce({});
  api.getWhatsAppConfig.mockRejectedValueOnce(Error());
  await click("Conectar WhatsApp");
  expect(host.textContent).toContain("Atualizar estado");
  expect(host.textContent).not.toContain("está pronto");
  expect(api.connectWhatsAppViaEmbeddedSignup).toHaveBeenCalledTimes(1);
});
it("WPP-05 order lookup checks exact order and allows retry", async () => {
  await mount("orders");
  const input = host.querySelector("input")!;
  act(() => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )!.set!.call(input, "order-a");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  api.getOrderDetail
    .mockResolvedValueOnce({ id: "wrong", external_order_id: "private" })
    .mockResolvedValueOnce({
      id: "order-a",
      external_order_id: "REF123",
      total: 3000,
      currency: "BRL",
    });
  await click("Consultar pedido");
  expect(host.textContent).not.toContain("private");
  await click("Consultar novamente");
  expect(host.textContent).toContain("REF123");
  expect(api.getOrderDetail).toHaveBeenLastCalledWith("order-a");
});
