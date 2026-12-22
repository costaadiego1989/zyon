/** @vitest-environment jsdom */
import React, { act } from "react";
import { it, expect, vi } from "vitest";
import { mount, me } from "./settings-fixture.js";
import { FinancePage, rangeFor } from "../../finance/FinancePage.js";
async function render() {
  const calls: URLSearchParams[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    const u = new URL(url);
    if (!u.pathname.endsWith("checkout-conversion"))
      return new Response("{}", { status: 503 });
    calls.push(u.searchParams);
    return Response.json({ sessions: 0 });
  });
  await mount(
    <FinancePage
      me={{ ...me, role: "OWNER" }}
      apiBaseUrl="https://api.example.test"
    />
  );
  await act(() =>
    Array.from(document.querySelectorAll<HTMLElement>("[role=tab]"))
      .find((b) => b.textContent === "Relatórios")!
      .click()
  );
  return calls;
}
it("T41-C64-empty cohort preserves financial export", async () => {
  await render();
  expect(document.body.textContent).toContain(
    "Sem dados para os filtros selecionados"
  );
  expect(document.body.textContent).toContain("Limpar filtros");
  expect(document.body.textContent).toContain("Conteúdo do arquivo");
});
it("T41-C65-reset period and all dimensions", async () => {
  const calls = await render();
  const click = (label: string) =>
    act(() =>
      Array.from(document.querySelectorAll("button"))
        .find((b) => b.textContent === label)!
        .click()
    );
  await click("Hoje");
  for (const [label, value] of [
    ["Canal da compra", "whatsapp"],
    ["Estratégia da oferta", "ticket"],
    ["Recurso de conversão", "coupon"],
  ] as const) {
    const select = document.querySelector<HTMLSelectElement>(
      `[aria-label="${label}"]`
    )!;
    await act(() => {
      select.value = value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
  }
  expect(Object.fromEntries(calls.at(-1)!)).toEqual({
    ...rangeFor("today"),
    channel: "whatsapp",
    strategy: "ticket",
    feature: "coupon",
  });
  await click("Limpar filtros");
  expect(Object.fromEntries(calls.at(-1)!)).toEqual(rangeFor("30d"));
});
