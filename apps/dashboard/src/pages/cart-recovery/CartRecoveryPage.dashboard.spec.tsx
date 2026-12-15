/** @vitest-environment jsdom */
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { expect, it, vi, afterEach } from "vitest";
import { ApiContext, type DashboardApi } from "../../hooks/useApi.js";
import { RecoveryStrategyEditor } from "./CartRecoveryPage.js";
import { useCartRecoveryPage } from "./useCartRecoveryPage.js";
let host: HTMLElement;
let root: Root;
const api = {
  getCartRecoveryConfig: vi.fn(async () => ({
    active_strategy: "offer_free_shipping",
  })),
  getCheckoutSettings: async () => ({ advancedRules: [] }),
  listCoupons: vi.fn(async () => [] as unknown[]),
  patchCartRecoveryConfig: vi.fn(async (patch) => patch),
  createCoupon: vi.fn(),
};
function Editor() {
  const vm = useCartRecoveryPage(true);
  return <RecoveryStrategyEditor vm={vm} />;
}
async function mount(key = "offer_coupon") {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <ApiContext.Provider value={api as unknown as DashboardApi}>
        <Editor />
      </ApiContext.Provider>
    )
  );
  await act(async () =>
    host.querySelector<HTMLInputElement>('input[value="' + key + '"]')!.click()
  );
}
async function click(label: string) {
  const button = Array.from(document.querySelectorAll("button")).find(
    (b) => b.textContent?.trim() === label
  )!;
  button.focus();
  await act(async () => button.click());
  return button;
}
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.clearAllMocks();
});
it("REC-05 empty coupons can open full form without activating strategy", async () => {
  await mount();
  await click("Criar cupom");
  expect(document.querySelector(".configuration-form")).toBeTruthy();
  expect(api.patchCartRecoveryConfig).not.toHaveBeenCalled();
});
it("REC-06 rule shortcut opens the existing condition editor", async () => {
  await mount("advanced_rule");
  await click("Criar regra avançada");
  expect(document.querySelector(".rule-editor__condition")).toBeTruthy();
});
it("REC-07 new coupon selected only after reread then linked once", async () => {
  await mount();
  await click("Criar cupom");
  api.listCoupons.mockResolvedValueOnce([
    {
      code: "TESTE",
      isActive: true,
      discountType: "percent",
      discountValue: 10,
    },
  ]);
  const field = document.querySelector<HTMLInputElement>(
    'input[placeholder="Ex.: BEMVINDO10"]'
  )!;
  act(() => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )!.set!.call(field, "TESTE");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () =>
    document.querySelector<HTMLButtonElement>('[type="submit"]')!.click()
  );
  expect(api.patchCartRecoveryConfig).not.toHaveBeenCalled();
  await click("Vincular cupom");
  expect(api.patchCartRecoveryConfig).toHaveBeenCalledTimes(1);
  expect(api.patchCartRecoveryConfig).toHaveBeenCalledWith({
    active_strategy: "offer_coupon",
    coupon_code: "TESTE",
  });
});
it("REC-08 cancel retains existing strategy and focus", async () => {
  await mount();
  const trigger = await click("Criar cupom");
  await click("Cancelar");
  expect(document.activeElement).toBe(trigger);
  expect(
    host.querySelector<HTMLInputElement>('input[value="offer_free_shipping"]')!
      .checked
  ).toBe(true);
});
