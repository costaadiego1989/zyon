// @vitest-environment jsdom
import { act } from "react";
import { vi } from "vitest";
import { CustomDomainPage } from "./custom-domains/CustomDomainPage.js";
import { IntegrationsPage } from "./integrations-page.js";
import { ui } from "./meta-ads-agent/test-helpers.js";
const api = {
  listDomains: async () => [], addDomain: vi.fn(async domain => ({ domain_id: "test", domain, verified: false })),
  getIntegrationApiKeys: async () => [], getWebhookEndpoints: async () => [], getWebhookDeliveries: async () => [],
  createWebhookEndpoint: vi.fn(async data => ({ ...data, id: "endpoint" })),
};
vi.mock("../hooks/useApi.js", () => ({ useApi: () => api }));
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

it("ZQA23 blocks invalid webhook submissions until the URL is corrected", async () => {
  const view = ui();
  const button = (label: string) => Array.from(view.container.querySelectorAll("button")).find(el => el.textContent?.trim() === label)!;
  try {
    await view.render(<IntegrationsPage apiBaseUrl="https://example.com" me={{ id: "shop" } as never} />);
    await act(async () => button("Webhooks").click());
    await view.change("Endereço de recebimento", "http://example.com");
    expect(view.container.textContent).toContain("Informe um endereço HTTPS");
    expect(button("Cadastrar webhook").disabled).toBe(true);
    await act(async () => button("Cadastrar webhook").click());
    expect(api.createWebhookEndpoint).not.toHaveBeenCalled();
    await view.change("Endereço de recebimento", "https://example.com/events");
    expect(view.container.textContent).not.toContain("Informe um endereço HTTPS");
    await act(async () => button("Cadastrar webhook").click());
    expect(api.createWebhookEndpoint).toHaveBeenCalledWith(expect.objectContaining({ url: "https://example.com/events", enabled: true }));
  } finally { await view.close(); }
});

it("ZQA25 explains invalid domains and submits only the correction", async () => {
  const view = ui();
  try {
    await view.render(<CustomDomainPage />);
    const input = view.container.querySelector<HTMLInputElement>("#store-domain")!;
    const enter = (value: string) => act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await enter("https://example.com");
    expect(view.container.querySelector("#store-domain-error")?.textContent).toContain("Informe apenas o domínio");
    await view.click("Adicionar domínio");
    expect(api.addDomain).not.toHaveBeenCalled();
    await enter("loja.example.com");
    expect(view.container.querySelector("#store-domain-error")).toBeNull();
    await view.click("Adicionar domínio");
    expect(api.addDomain).toHaveBeenCalledWith("loja.example.com");
  } finally { await view.close(); }
});
