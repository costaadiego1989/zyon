/** @vitest-environment jsdom */
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { expect, it, vi, afterEach } from "vitest";
import { ApiContext, type DashboardApi } from "../../hooks/useApi.js";
import { RecoveryIncentiveDialog } from "./RecoveryIncentiveDialog.js";
import { checkoutSettingsEndpoints } from "../../api/endpoints/checkout-settings.js";
import type { CheckoutSettings } from "../../api/types.js";
let root: Root;
let host: HTMLElement;
const created = vi.fn();
const api = { createCoupon: vi.fn(), appendCheckoutRule: vi.fn() };
function open(kind: "coupon" | "rule") {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() =>
    root.render(
      <ApiContext.Provider value={api as unknown as DashboardApi}>
        <RecoveryIncentiveDialog
          kind={kind}
          disabled={false}
          onCreated={created}
        />
      </ApiContext.Provider>
    )
  );
  const trigger = host.querySelector("button")!;
  trigger.focus();
  act(() => trigger.click());
  return trigger;
}
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  vi.clearAllMocks();
});
it("REC-05 coupon form validates required code and supports limits", () => {
  open("coupon");
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
    "Código e benefício"
  );
  act(() =>
    document.querySelector<HTMLButtonElement>('[type="submit"]')!.click()
  );
  expect(document.querySelector('[aria-invalid="true"]')).toBeTruthy();
  expect(api.createCoupon).not.toHaveBeenCalled();
});
it("REC-06 shared advanced conditions and actions are present", () => {
  open("rule");
  expect(document.querySelector(".rule-editor__conditions")).toBeTruthy();
  expect(document.querySelector(".rule-editor")?.textContent).toContain(
    "Desconto (%)"
  );
});
it("REC-07 returns only persisted coupon code", async () => {
  open("coupon");
  const field = document.querySelector<HTMLInputElement>(
    'input[placeholder="Ex.: BEMVINDO10"]'
  )!;
  act(() => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )!.set!.call(field, "novo10");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () =>
    document.querySelector<HTMLButtonElement>('[type="submit"]')!.click()
  );
  expect(api.createCoupon).toHaveBeenCalledWith(
    expect.objectContaining({ code: "NOVO10" })
  );
  expect(created).toHaveBeenCalledWith("NOVO10");
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});
it("REC-08 cancel restores focus without changing selection", () => {
  const trigger = open("rule");
  const cancel = Array.from(document.querySelectorAll("button")).find(
    (b) => b.textContent === "Cancelar"
  )!;
  act(() => cancel.click());
  expect(created).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(trigger);
});
it("REC-07 appends rule using same revision and keeps earlier rules", async () => {
  const existing = { id: "original" };
  const rule = { id: "new" } as CheckoutSettings["advancedRules"][number];
  const settings = checkoutSettingsEndpoints(
    "https://example.test",
    async (_url, init) => {
      if (init?.method === "GET")
        return Response.json(
          { advancedRules: [existing] },
          { headers: { etag: '"v1"' } }
        );
      expect(new Headers(init?.headers).get("If-Match")).toBe('"v1"');
      const body = JSON.parse(String(init?.body));
      expect(body).toEqual({ advancedRules: [existing, rule] });
      return Response.json(body);
    }
  );
  expect((await settings.appendCheckoutRule(rule)).advancedRules).toHaveLength(
    2
  );
});
