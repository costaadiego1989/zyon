/** @vitest-environment jsdom */
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { expect, it, vi, afterEach } from "vitest";
import { ApiContext, type DashboardApi } from "../../hooks/useApi.js";
import { CheckoutRecoveryDialog } from "./CheckoutRecoveryDialog.js";
import { RecoveryStrategyEditor } from "../cart-recovery/CartRecoveryPage.js";
import { useCartRecoveryPage } from "../cart-recovery/useCartRecoveryPage.js";
let root: Root;
let config = { active_strategy: "offer_free_shipping" };
const api = {
  getCartRecoveryConfig: async () => config,
  getCheckoutSettings: async () => ({ advancedRules: [] }),
  listCoupons: async () => [],
  patchCartRecoveryConfig: vi.fn(
    async (change) => (config = { ...config, ...change })
  ),
  patchCheckoutSettings: vi.fn(),
};
function Page() {
  const vm = useCartRecoveryPage(true);
  return <RecoveryStrategyEditor vm={vm} />;
}
async function mount() {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () =>
    root.render(
      <ApiContext.Provider value={api as unknown as DashboardApi}>
        <CheckoutRecoveryDialog onRuleCreated={vi.fn()} onClose={vi.fn()} />
      </ApiContext.Provider>
    )
  );
}
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.clearAllMocks();
});
it("CHK-03 displays shared strategies without saving checkout", async () => {
  await mount();
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
    "Estratégia de recuperação"
  );
  expect(api.patchCartRecoveryConfig).not.toHaveBeenCalled();
  expect(api.patchCheckoutSettings).not.toHaveBeenCalled();
});
it("CHK-04 saving from checkout survives reload of recovery with one write", async () => {
  await mount();
  const selector = 'input[value="personalized_cross_sell"]';
  await act(async () =>
    document.querySelector<HTMLInputElement>(selector)!.click()
  );
  expect(api.patchCartRecoveryConfig).toHaveBeenCalledTimes(1);
  await act(async () =>
    root.render(
      <ApiContext.Provider value={api as unknown as DashboardApi}>
        <Page />
      </ApiContext.Provider>
    )
  );
  expect(document.querySelector<HTMLInputElement>(selector)?.checked).toBe(
    true
  );
  expect(api.patchCheckoutSettings).not.toHaveBeenCalled();
});
