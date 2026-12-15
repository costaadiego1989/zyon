/** @vitest-environment jsdom */
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { it, expect, vi } from "vitest";
import { ApiContext, type DashboardApi } from "../../hooks/useApi.js";
import { showToast } from "../../components/Toast.js";
import { useDeliveryPage } from "./useDeliveryPage.js";
vi.mock("../../components/Toast.js", () => ({ showToast: vi.fn() }));

for (const failure of [false, true])
  it(
    failure
      ? "ENT-02 one failure toast, no changes"
      : "ENT-01 save only own delivery, one success toast",
    async () => {
      Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
      vi.clearAllMocks();
      const updateDeliveryConfig = vi.fn(async () => {
        if (failure) throw Error("offline");
      });
      const api = {
        getDeliveryConfig: async () => ({
          melhorEnvioEnabled: true,
          ownDelivery: { enabled: false, flatPriceCents: 800 },
        }),
        getShipments: async () => ({ items: [], total: 0 }),
        updateDeliveryConfig,
      };
      let vm!: ReturnType<typeof useDeliveryPage>;
      function View() {
        vm = useDeliveryPage();
        return null;
      }
      const root = createRoot(document.createElement("div"));
      try {
        await act(async () =>
          root.render(
            <ApiContext.Provider value={api as unknown as DashboardApi}>
              <View />
            </ApiContext.Provider>
          )
        );
        const previous = vm.config.ownDelivery;
        await act(async () => {
          const save = vm.saveOwnDeliveryConfig({ flatPriceCents: 900 });
          if (failure) await expect(save).rejects.toThrow("ajustes");
          else await save;
        });
        expect(showToast).toHaveBeenCalledTimes(1);
        expect(showToast).toHaveBeenCalledWith(
          failure ? "error" : "success",
          expect.any(String)
        );
        expect(updateDeliveryConfig).toHaveBeenCalledWith({
          ownDelivery: { ...previous, enabled: true, flatPriceCents: 900 },
        });
        expect(vm.config.melhorEnvioEnabled).toBe(true);
        expect(vm.config.ownDelivery.flatPriceCents).toBe(failure ? 800 : 900);
      } finally {
        act(() => root.unmount());
      }
    }
  );
