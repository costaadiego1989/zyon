/** @vitest-environment jsdom */
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { expect, it, vi, afterEach } from "vitest";
import { ApiContext, type DashboardApi } from "../../hooks/useApi.js";
import { StoreSettingsPage } from "./store-settings-page.js";
import type { BudgetSettings } from "./budget-settings.js";
vi.mock("./useSeoSettingsTab.js", () => ({
  useSeoSettingsTab: () => ({ state: {} }),
}));
let host: HTMLElement, root: Root;
let budget: BudgetSettings;
const api = {
  getStoreSettings: async () => ({ budget }),
  merchantProfile: async () => ({ name: "Loja" }),
  getMerchantTheme: async () => ({}),
  putStoreSettings: vi.fn(async (data: { budget: BudgetSettings }) => {
    budget = data.budget;
    return data;
  }),
};
async function click(text: string) {
  const b = Array.from(host.querySelectorAll("button")).find(
    (el) => el.textContent?.trim() === text
  )!;
  await act(async () => b.click());
}
async function mount(whatsapp = "") {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  budget = { enabled: false, email: "", whatsapp };
  host = document.createElement("div");
  root = createRoot(host);
  await act(async () =>
    root.render(
      <ApiContext.Provider value={api as unknown as DashboardApi}>
        <StoreSettingsPage />
      </ApiContext.Provider>
    )
  );
  await click("Orçamento");
}
function phone() {
  return host.querySelector<HTMLInputElement>('input[type="tel"]')!;
}
function edit(value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )!.set!.call(phone(), value);
    phone().dispatchEvent(new Event("input", { bubbles: true }));
  });
}
afterEach(() => {
  act(() => root.unmount());
  vi.clearAllMocks();
});
it("ORC-01 shared switch persists active state", async () => {
  await mount();
  const toggle = host.querySelector<HTMLButtonElement>(
    'button[role="switch"]'
  )!;
  act(() => toggle.click());
  await click("Salvar configurações");
  expect(budget.enabled).toBe(true);
  expect(toggle.getAttribute("aria-checked")).toBe("true");
});
it("ORC-02 example uses national DDD", async () => {
  await mount();
  expect(phone().placeholder).toBe("(11) 99999-9999");
});
it("ORC-03 DDD 55 remains intact", async () => {
  await mount();
  edit("(55) 99999-8888");
  await click("Salvar configurações");
  expect(budget.whatsapp).toBe("55999998888");
});
it("ORC-04 international value survives and is optional", async () => {
  await mount("+12025550123");
  await click("Salvar configurações");
  expect(budget.whatsapp).toBe("+12025550123");
  edit("");
  await click("Salvar configurações");
  expect(budget.whatsapp).toBe("");
});
it("ORC-05 malformed contact fails before save", async () => {
  await mount();
  edit("abc11999998888");
  await click("Salvar configurações");
  expect(api.putStoreSettings).not.toHaveBeenCalled();
  expect(phone().getAttribute("aria-invalid")).toBe("true");
});
