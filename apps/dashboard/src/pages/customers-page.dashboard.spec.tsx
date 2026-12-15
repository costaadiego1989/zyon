/** @vitest-environment jsdom */
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { it, expect, vi, afterEach, beforeEach } from "vitest";
import { ApiContext, type DashboardApi } from "../hooks/useApi.js";
import type { MerchantProfile } from "../api/types.js";
import { CustomersPage } from "./customers-page.js";
const profile = { full_name: "Ana", phone: "5511999991234" };
const page = {
  total: 40,
  data: [{ id: "abc", profile, first_seen_at: "", last_seen_at: "" }],
};
let root: Root;
let host: HTMLElement;
const api = {
  searchCustomers: vi.fn(),
  getCustomerMetrics: async () => ({}),
  getDirectoryDetail: vi.fn(),
  exportCustomers: vi.fn(),
};
beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  api.searchCustomers.mockReset().mockResolvedValue(page);
  api.getDirectoryDetail.mockResolvedValue({ profile, purchase_history: [] });
  await act(async () =>
    root.render(
      <ApiContext.Provider value={api as unknown as DashboardApi}>
        <CustomersPage me={{ id: "store" } as MerchantProfile} apiBaseUrl="" />
      </ApiContext.Provider>
    )
  );
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const settle = async () =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(300);
  });
function input(selector: string, value: string) {
  const el = host.querySelector(selector) as HTMLInputElement;
  Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value"
  )!.set!.call(el, value);
  act(() => {
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
function click(label: string) {
  const button = Array.from(host.querySelectorAll("button")).find(
    (b) => b.textContent?.trim() === label
  );
  expect(button).toBeTruthy();
  act(() => button!.click());
}
it("CLI-01 searches outside current results", async () => {
  input('[type="search"]', "Ana");
  await settle();
  expect(api.searchCustomers).toHaveBeenLastCalledWith(
    expect.objectContaining({ term: "Ana" }),
    1
  );
});
it("CLI-02 uses standard numbered pages", async () => {
  await settle();
  act(() =>
    host
      .querySelector<HTMLButtonElement>('[aria-label="Próxima página"]')!
      .click()
  );
  await settle();
  expect(api.searchCustomers).toHaveBeenLastCalledWith(expect.anything(), 2);
});
it("CLI-03 removes local accumulation", async () => {
  await settle();
  expect(host.textContent).toContain("Ana");
  expect(host.textContent).not.toMatch(
    /Carregar mais clientes|clientes carregados/
  );
});
it("CLI-04 shows full phone in detail", async () => {
  await settle();
  click("Ana");
  await settle();
  expect(document.querySelector(".customer-detail")?.textContent).toContain(
    "(11) 99999-1234"
  );
});
it("CLI-05 opens WhatsApp without prefilled message", async () => {
  await settle();
  const link = host.querySelector(".customer-phone a");
  expect(link?.getAttribute("href")).toBe("https://wa.me/5511999991234");
  expect(link?.getAttribute("target")).toBe("_blank");
});
it("CLI-07 exports the whole filter and reports failure", async () => {
  api.exportCustomers.mockRejectedValueOnce(Error("offline"));
  input('[type="search"]', "Ana");
  await settle();
  click("Exportar CSV");
  await settle();
  expect(api.exportCustomers).toHaveBeenCalledWith(
    expect.objectContaining({ term: "Ana" })
  );
  expect(host.querySelector('[role="alert"]')?.textContent).toContain(
    "exportar"
  );
});
it("UI-05 rejects an inverted range", async () => {
  input('[aria-label="Data inicial"]', "2026-12-10");
  input('[aria-label="Data final"]', "2026-12-01");
  await settle();
  expect(host.querySelector('[role="alert"]')?.textContent).toContain(
    "data inicial"
  );
  expect(api.searchCustomers).not.toHaveBeenCalled();
});
it("UI-06 loading does not flash empty state", () => {
  expect(host.textContent).not.toContain("começa aqui");
  expect(host.querySelector("table")).toBeNull();
});
it("UI-07 empty results clear filters", async () => {
  api.searchCustomers.mockResolvedValueOnce({ total: 0, data: [] });
  input('[type="search"]', "ausente");
  await settle();
  click("Limpar filtros");
  await settle();
  expect(host.textContent).toContain("Ana");
});
it("UI-08 retries failed requests", async () => {
  api.searchCustomers.mockRejectedValueOnce(Error("offline"));
  await settle();
  expect(host.querySelector('[role="alert"]')).toBeTruthy();
  click("Tentar novamente");
  await settle();
  expect(host.textContent).toContain("Ana");
});
