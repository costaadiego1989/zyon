/** @vitest-environment jsdom */
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { it, expect, vi } from "vitest";
import { TriggerCard } from "./TriggerCard.js";
function card() {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement("div");
  const root = createRoot(host);
  const configure = vi.fn(),
    toggle = vi.fn();
  act(() =>
    root.render(
      <TriggerCard
        trigger="checkout_abandoned"
        enabled={false}
        busy={false}
        onChange={toggle}
        onConfigure={configure}
      />
    )
  );
  return { host, configure, toggle, close: () => act(() => root.unmount()) };
}
it("CHK-02 explains inactivity, purchase and consent", () => {
  const c = card();
  try {
    expect(c.host.textContent).toContain(
      "5 minutos sem atividade e sem compra concluída"
    );
    expect(c.host.textContent).toContain("autorização do comprador");
  } finally {
    c.close();
  }
});
it("CHK-03 configure an inactive signal without enabling it", () => {
  const c = card();
  try {
    act(() =>
      c.host
        .querySelector<HTMLButtonElement>('[title="Configurar sinal"]')!
        .click()
    );
    expect(c.configure).toHaveBeenCalledTimes(1);
    expect(c.toggle).not.toHaveBeenCalled();
  } finally {
    c.close();
  }
});
