/** @vitest-environment jsdom */
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { it, expect, vi, afterEach } from "vitest";
import type { MerchantProfile } from "../../api/types.js";
import { SupportSettingsPage } from "./support-settings-page.js";
const csv = vi.fn();
vi.mock("../../hooks/useCsvExport.js", () => ({
  downloadCsv: (...args: unknown[]) => csv(...args),
}));
vi.mock("../../hooks/useSupportSocket.js", () => ({
  useSupportSocket: () => ({ connected: false }),
}));
vi.mock("./tabs/SupportFaqTab.js", () => ({ SupportFaqTab: () => null }));
let root: Root, host: HTMLElement;
async function mount() {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const rows = ["=buscar", "oculto"].map((buyerMessage, index) => ({
    id: "ticket-" + index,
    merchantId: "a",
    status: "open",
    createdAt: new Date().toISOString(),
    sessionId: "s",
    buyerMessage,
  }));
  vi.stubGlobal("fetch", async (url: string) =>
    Response.json(
      String(url).includes("notification-settings")
        ? { fallbackPhone: null }
        : rows
    )
  );
  host = document.createElement("div");
  root = createRoot(host);
  await act(async () =>
    root.render(
      <SupportSettingsPage
        me={{ role: "ADMIN", id: "a", user_id: "u" } as MerchantProfile}
        apiBaseUrl="https://example.test"
      />
    )
  );
}
function click(label: string) {
  const b = Array.from(host.querySelectorAll("button")).find(
    (el) => el.textContent?.trim() === label
  )!;
  act(() => b.click());
}
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});
it("SUP-01 authorized operator opens dedicated alerts tab", async () => {
  await mount();
  const section = host.querySelector(".support-notification-settings")!;
  expect(section.closest("[hidden]")).not.toBeNull();
  click("Alertas de atendimento");
  expect(section.closest("[hidden]")).toBeNull();
});
it("SUP-04 CSV uses filtered rows and escapes spreadsheet formulas", async () => {
  await mount();
  const input = host.querySelector<HTMLInputElement>('input[type="search"]')!;
  act(() => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )!.set!.call(input, "buscar");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  click("Exportar CSV");
  expect(csv).toHaveBeenCalledOnce();
  expect(csv.mock.calls[0][1]).toEqual([expect.stringContaining("'=buscar")]);
});
