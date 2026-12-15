/** @vitest-environment jsdom */
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { it, expect } from "vitest";
import { ApiContext, type DashboardApi } from "../../../hooks/useApi.js";
import { TriggerEditor } from "./TriggerEditor.js";
it("CHK-01 shows declined payment copy with an alternative method", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(document.createElement("div"));
  try {
    await act(async () =>
      root.render(
        <ApiContext.Provider
          value={{ listCoupons: async () => [] } as unknown as DashboardApi}
        >
          <TriggerEditor
            trigger="payment_failed"
            busy={false}
            onSave={() => {}}
            onCancel={() => {}}
          />
        </ApiContext.Provider>
      )
    );
    expect(document.body.textContent).toContain(
      "Mensagem em caso de pagamento recusado"
    );
    expect(document.querySelector("textarea")?.placeholder).toContain("Pix");
  } finally {
    act(() => root.unmount());
  }
});
