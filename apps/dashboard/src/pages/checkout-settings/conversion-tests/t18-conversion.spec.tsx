/** @vitest-environment jsdom */
import React, { act, useState } from "react";
import { expect, it } from "vitest";
import { ConversionSettings } from "../components/ConversionSettings.js";
import type { ConversionSettings as Settings } from "@zyon/shared-types";
import { mount } from "./settings-fixture.js";
function Editor() {
  const [saved, save] = useState<Settings>({});
  const [draft, set] = useState<Settings>({});
  const [open, show] = useState(true);
  return (
    <>
      {open && <ConversionSettings value={draft} onChange={set} disabled={false} />}
      <button
        onClick={() => {
          save(draft);
          show(false);
          set({});
        }}
      >
        Salvar
      </button>
      <button
        onClick={() => {
          set(saved);
          show(true);
        }}
      >
        Reabrir
      </button>
    </>
  );
}
const button = (text: string) =>
  Array.from(document.querySelectorAll("button")).find((b) => b.textContent === text)!;
const click = async (el: HTMLElement) => act(() => el.click());
const radio = (s: string) => document.querySelector<HTMLInputElement>('input[value="' + s + '"]')!;
it("T18-C3-direct links to source configuration", async () => {
  await mount(<Editor />);
  for (const route of ["coupons", "payment-connections", "delivery", "cross-sell", "reviews", "cashback"]) {
    expect(document.querySelector('a[href="#' + route + '"]')?.textContent).toBeTruthy();
  }
});
it("T18-C23-savings initially chosen with all features off", async () => {
  await mount(<Editor />);
  expect(radio("savings").checked).toBe(true);
  expect(document.querySelectorAll("[role=switch][aria-checked=true]")).toHaveLength(0);
});
it("T18-C24-describe all strategy options", async () => {
  await mount(<Editor />);
  expect(document.body.textContent).toContain("Equilíbrio entre benefício, chance de compra e rentabilidade");
  expect(document.body.textContent).toContain("Maior economia para o cliente");
  expect(document.body.textContent).toContain("Maior ticket médio");
});
it("T18-C29-share choice and reopen both channels", async () => {
  await mount(<Editor />);
  await click(radio("ticket"));
  await click(button("Aplicar aos dois canais"));
  await click(button("Salvar"));
  await click(button("Reabrir"));
  expect(radio("ticket").checked).toBe(true);
  await click(button("WhatsApp"));
  expect(radio("ticket").checked).toBe(true);
  await click(button("Ativar recomendados"));
  expect(document.querySelectorAll("[role=switch][aria-checked=true]")).toHaveLength(9);
});
