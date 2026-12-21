/** @vitest-environment jsdom */
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { IdleDraft } from "../lib/draft.js";
import { TriggerEditor } from "./TriggerEditor.js";
import { ApiContext, type DashboardApi } from "../../../hooks/useApi.js";

const legacy: IdleDraft = { storefront: { mode: "legacy" }, whatsapp: { mode: "legacy" } };
let root: Root;
async function mount(idle = legacy, busy = false) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const save = vi.fn();
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(<ApiContext.Provider value={{ listCoupons: async () => [] } as unknown as DashboardApi}>
    <TriggerEditor trigger="idle_30_seconds" busy={busy} onCancel={vi.fn()} onSave={save} idle={idle}
      agent={{ tone: "friendly", persona: "Atendimento breve" }} idleSeconds={180} />
  </ApiContext.Provider>));
  const apply = Array.from(document.querySelectorAll("button")).find(btn => btn.textContent?.includes("Aplicar ao rascunho"))!;
  return { apply, save };
}
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
});

function field<T extends HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(label: string): T {
  const element = Array.from(document.querySelectorAll("label")).find(node => node.textContent === label);
  expect(element, label).toBeDefined();
  return document.getElementById(element!.htmlFor) as T;
}

function set(label: string, value: string) {
  const target = field(label);
  act(() => {
    target.focus();
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(target), "value")!.set!.call(target, value);
    target.dispatchEvent(new Event(target instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
  });
  return target;
}

it("Zyon_IDL_03", async () => {
  const { apply, save } = await mount();
  expect(field("Modo no Storefront").value).toBe("legacy");
  expect(field("Modo no WhatsApp").value).toBe("legacy");
  set("Modo no WhatsApp", "ai");
  const tone = field<HTMLSelectElement>("Tom no WhatsApp");
  expect(tone.value).toBe("inherit");
  expect(document.body.textContent).toContain("Atendimento breve");
  expect(Array.from(tone.options).map(o => o.text)).toEqual([
    "Herdar do agente", "Consultivo", "Amigável", "Comercial", "Premium", "Direto", "Técnico", "Personalizado",
  ]);
  for (const choice of ["consultative", "friendly", "commercial", "premium", "direct", "technical", "inherit"]) {
    set("Tom no WhatsApp", choice);
    act(() => apply.click());
    expect(save).toHaveBeenLastCalledWith({ idleSeconds: 180, idle: { ...legacy, whatsapp: { mode: "ai", tone: choice } } });
  }
  set("Tom no WhatsApp", "custom");
  expect(apply.disabled).toBe(true);
  expect(set("Estilo no WhatsApp", "a".repeat(201)).getAttribute("aria-invalid")).toBe("true");
  expect(apply.disabled).toBe(true);
  set("Estilo no WhatsApp", "  Explique em uma frase  ");
  act(() => apply.click());
  expect(save).toHaveBeenLastCalledWith({ idleSeconds: 180, idle: { ...legacy,
    whatsapp: { mode: "ai", tone: "custom", customTone: "Explique em uma frase" } } });
});

it("Zyon_IDL_06", async () => {
  const initial = { ...legacy, storefront: { mode: "fixed", text: "Precisa de ajuda?" } } as const;
  const { apply, save } = await mount(initial);
  expect(field("Mensagem no Storefront").value).toEqual("Precisa de ajuda?");
  for (const value of ["", "  ", "a".repeat(301)]) {
    const element = set("Mensagem no Storefront", value);
    expect(element.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(element.getAttribute("aria-describedby")!)?.textContent).toContain("300");
    expect(apply.disabled).toBe(true);
    act(() => apply.click());
  }
  expect(save).not.toHaveBeenCalled();
  expect(initial.storefront.text).toBe("Precisa de ajuda?");
  const text = "a".repeat(299) + "💬";
  set("Mensagem no Storefront", text);
  expect(document.body.textContent).toContain("300/300");
  act(() => apply.click());
  expect(save).toHaveBeenCalledWith({ idleSeconds: 180, idle: { ...legacy, storefront: { mode: "fixed", text } } });
});

it("tempo vazio, fracionário ou fora do intervalo não se torna válido por arredondamento", async () => {
  const { apply, save } = await mount();
  for (const raw of ["", "9", "15.5", "3601"]) {
    expect(set("Tempo de inatividade", raw).getAttribute("aria-invalid")).toBe("true");
    expect(apply.disabled).toBe(true);
    act(() => apply.click());
  }
  expect(save).not.toHaveBeenCalled();
  for (const value of [10, 3600]) {
    set("Tempo de inatividade", String(value));
    act(() => apply.click());
    expect(save).toHaveBeenLastCalledWith({ idleSeconds: value, idle: legacy });
  }
});

it("alternar o modo preserva o texto local sem incluí-lo no modo IA", async () => {
  const { apply, save } = await mount();
  set("Modo no WhatsApp", "fixed");
  set("Mensagem no WhatsApp", "Minha mensagem");
  set("Modo no WhatsApp", "ai");
  set("Tom no WhatsApp", "premium");
  act(() => apply.click());
  expect(save).toHaveBeenCalledWith({ idleSeconds: 180, idle: { ...legacy, whatsapp: { mode: "ai", tone: "premium" } } });
  set("Modo no WhatsApp", "fixed");
  expect(field("Mensagem no WhatsApp").value).toBe("Minha mensagem");
});

it("aguarda a leitura sem permitir editar nem aplicar", async () => {
  const { apply, save } = await mount(legacy, true);
  expect(field("Modo no WhatsApp").disabled).toBe(true);
  expect(field("Modo no Storefront").disabled).toBe(true);
  expect(field("Tempo de inatividade").disabled).toBe(true);
  act(() => apply.click());
  expect(save).not.toHaveBeenCalled();
});
