import { CouponForm } from "./coupons/CouponForm.js";
// @vitest-environment jsdom
import React, { act } from "react";
import { CategoriesPage } from "./categories/CategoriesPage.js";
import { expect, it, vi } from "vitest";
import { useCouponsPage } from "./coupons/useCouponsPage.js";
import { ui } from "./meta-ads-agent/test-helpers.js";
const api = { listCategories: vi.fn().mockResolvedValue([]), createCategory: vi.fn(), createCoupon: vi.fn(), listCoupons: vi.fn().mockResolvedValue([]), editCoupon: vi.fn() };
vi.mock("../hooks/useApi.js", () => ({ useApi: () => api }));
it("ZQA12 category actions send the chosen status", async () => {
  const view = ui();
  const click = async (label: string) => act(async () => {
    const button = Array.from(document.querySelectorAll("button")).find(el => el.textContent?.trim() === label);
    expect(button, label).toBeDefined();
    button!.click();
  });
  try {
    await view.render(<CategoriesPage apiBaseUrl="" me={{ id: "shop" } as never} />);
    for (const label of ["Salvar como rascunho", "Salvar e publicar"]) {
      await click("Nova categoria");
      const name = document.querySelector<HTMLInputElement>('input[placeholder="Ex.: Camisetas"]')!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(name, "Nova");
        name.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await click(label);
    }
    expect(api.createCategory.mock.calls.map(([shop, data]) => [shop, data.slug, data.is_active]))
      .toEqual([["shop", "nova", false], ["shop", "nova", true]]);
    expect(api.listCategories).toHaveBeenCalledTimes(3);
  } finally { await view.close(); }
});

it("ZQA14 sends draft and scheduled publication to the API and reloads each", async () => {
  let vm!: ReturnType<typeof useCouponsPage>;
  function Probe() { vm = useCouponsPage(); return <CouponForm vm={vm} />; }
  const view = ui();
  try {
    await view.render(<Probe />);
    for (const [label, code] of [["Salvar como rascunho", "DRAFT"], ["Salvar e publicar", "LIVE"]] as const) {
      await act(() => vm.openForm());
      await act(() => vm.patch({ code, startsAt: "2099-01-01" }));
      await act(async () => Array.from(document.querySelectorAll("button")).find(el => el.textContent === label)!.click());
      expect(vm.showForm).toBe(false);
    }
    expect(api.createCoupon.mock.calls.map(([data]) => [data.code, data.starts_at, data.is_active]))
      .toEqual([["DRAFT", "2099-01-01", false], ["LIVE", "2099-01-01", true]]);
    expect(api.listCoupons).toHaveBeenCalledTimes(3);
  } finally { await view.close(); }
});
