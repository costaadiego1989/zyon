/** @vitest-environment jsdom */
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { it, expect, vi } from "vitest";
import { OwnDeliveryConfigPanel } from "./OwnDeliveryCard.js";
it("ENT-02 validation remains local, server failure preserves fields without duplicate alert", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(document.createElement("div")),
    close = vi.fn(),
    save = vi.fn().mockRejectedValue(Error("offline"));
  try {
    await act(async () =>
      root.render(
        <OwnDeliveryConfigPanel
          config={{
            enabled: true,
            mode: "fixed",
            flatPriceCents: 800,
            freeAboveCents: null,
            neighborhoods: [],
            radiusZones: [],
            estimatedValue: 60,
            estimatedUnit: "minutes",
          }}
          saving={false}
          onSave={save}
          onClose={close}
          originZip="01001000"
        />
      )
    );
    const submit =
      document.querySelector<HTMLButtonElement>('[type="submit"]')!;
    const estimate = document.querySelector<HTMLInputElement>(
      'input[type="number"]'
    )!;
    function edit(value: string) {
      act(() => {
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          "value"
        )!.set!.call(estimate, value);
        estimate.dispatchEvent(new Event("input", { bubbles: true }));
      });
    }
    edit("");
    await act(async () => submit.click());
    expect(save).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("prazo inteiro");
    edit("90");
    await act(async () => submit.click());
    expect(save).toHaveBeenCalledOnce();
    expect(close).not.toHaveBeenCalled();
    expect(estimate.value).toBe("90");
    expect(document.querySelector('[role="alert"]')).toBeNull();
  } finally {
    act(() => root.unmount());
  }
});
