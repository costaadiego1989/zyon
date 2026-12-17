import { CouponForm } from "./coupons/CouponForm.js";
// @vitest-environment jsdom
import React, { act } from "react";
import { useCategoriesPage } from "./categories/useCategoriesPage.js";
import { expect, it, vi } from "vitest";
import { CategoryForm } from "./categories/components/CategoryForm.js";
import { useCouponsPage } from "./coupons/useCouponsPage.js";
import { ui } from "./meta-ads-agent/test-helpers.js";
const api = { listCategories: vi.fn().mockResolvedValue([]), createCategory: vi.fn(), createCoupon: vi.fn(), listCoupons: vi.fn().mockResolvedValue([]), editCoupon: vi.fn() };
vi.mock("../hooks/useApi.js", () => ({ useApi: () => api }));
it("ZQA12 category actions send the chosen status", async () => {
  const view = ui();
  function Probe() {
    const vm = useCategoriesPage({ merchantId: "shop" });
    return <CategoryForm mode="create" category={null} parentOptions={[]} saving={vm.saving}
      onSave={data => void vm.createCategory(data as Parameters<typeof vm.createCategory>[0])} onCancel={vm.cancelForm} />;
  }
  try {
    await view.render(<Probe />);
    const name = document.querySelector<HTMLInputElement>("form input")!;
    await act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(name, "Nova");
      name.dispatchEvent(new Event("input", { bubbles: true }));
    });
    for (const label of ["Salvar como rascunho", "Salvar e publicar"]) {
      await act(async () => Array.from(document.querySelectorAll("button")).find(el => el.textContent === label)!.click());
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
