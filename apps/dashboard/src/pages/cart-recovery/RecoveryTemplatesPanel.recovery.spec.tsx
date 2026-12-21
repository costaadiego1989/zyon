/** @vitest-environment jsdom */
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { expect, it, vi, afterEach } from "vitest";
import { RecoveryTemplatesPanel } from "./RecoveryTemplatesPanel.js";

const api = vi.hoisted(() => ({ getRecoveryTemplates: vi.fn(), saveRecoveryStep: vi.fn(), generateRecoveryStep: vi.fn() }));
vi.mock("../../api/endpoints/cart-recovery-templates.js", () => api);

let root: Root;
let host: HTMLElement;
const current = { step: 1, id: "v1", channel: "whatsapp", tone: "direct", revision: 1,
  body: "Convite {{buyerName}} {{link}}", status: "approved", createdAt: "2026-12-20T13:00:00Z" };
const next = { ...current, id: "v2", revision: 2, body: "Novo convite {{link}}", status: "submitted" };

function button(name: string) {
  const control = Array.from(host.querySelectorAll("button")).find(b => b.textContent?.trim() === name);
  if (!control) throw new Error("Botão ausente " + name);
  return control;
}
function channel(name: string) {
  return Array.from(host.querySelectorAll("fieldset")).find(el => el.querySelector("legend")?.textContent?.trim() === name)!;
}
function fill(name: string, value: string) {
  const field = channel(name).querySelector("textarea")!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function open() {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const shared = { revision: 0, source: "legacy", active: null, candidate: null, history: [] };
  api.getRecoveryTemplates.mockResolvedValue({
    email: { subject: "Retome", body: "E-mail {{link}}" }, whatsapp: { body: "Compartilhado {{link}}", revision: 1, status: "approved" },
    whatsappConnected: true, effectiveChannel: "whatsapp_template",
    steps: [0, 1, 2].map(step => ({ step, email: shared, whatsapp: step !== 1 ? shared : {
      revision: 1, source: "step", active: current, candidate: null, history: [current],
    } })),
  });
  await act(async () => root.render(<RecoveryTemplatesPanel apiBaseUrl="/local" />));
  await act(async () => button("Lembrete de 24 horas").click());
}
afterEach(() => { act(() => root.unmount()); host.remove(); vi.resetAllMocks(); });

it("Zyon_TPL_06", async () => {
  await open();
  api.saveRecoveryStep.mockResolvedValueOnce({ whatsapp: { ok: true, version: next } });
  fill("WhatsApp", next.body);
  await act(async () => button("Salvar e enviar para análise").click());
  expect(api.saveRecoveryStep).toHaveBeenCalledWith("/local", 1, {
    whatsapp: { tone: "direct", expectedRevision: 1, body: next.body },
  });
  const status = channel("WhatsApp").querySelector('[role="status"]')!;
  expect(status.textContent).toContain("Em uso · Versão 1");
  expect(status.textContent).toContain("Versão 2 · Em análise pela Meta");
  expect(channel("WhatsApp").querySelector("textarea")!.value).toBe(next.body);
});

it("points to only the invalid channel and refuses malformed or oversized input", async () => {
  await open();
  for (const [body, error] of [["Sem link", "Inclua {{link}}"], ["{{coupon}} {{link}}", "Use somente"], ["{{link}}" + "x".repeat(1017), "1.024"]]) {
    fill("WhatsApp", body);
    expect(channel("WhatsApp").querySelector('[role="alert"]')?.textContent).toContain(error);
    expect(channel("WhatsApp").querySelector("textarea")?.getAttribute("aria-invalid")).toBe("true");
    expect(channel("E-mail").querySelector('[role="alert"]')).toBeNull();
    expect(host.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(true);
  }
  expect(api.saveRecoveryStep).not.toHaveBeenCalled();
});

it("previews generated drafts for the current step and preserves edits on return", async () => {
  await open();
  api.generateRecoveryStep.mockResolvedValueOnce({ step: 1, source: "ai",
    email: { subject: "Volte {{buyerName}}", body: "Novo e-mail {{link}}" }, whatsapp: { body: "Volte {{buyerName}} {{link}}" } });
  await act(async () => button("Gerar mensagens com IA").click());
  const preview = channel("WhatsApp").querySelector("details")!;
  await act(async () => preview.querySelector("summary")!.click());
  expect(preview.open).toBe(true);
  expect(preview.textContent).toContain("Volte Ana");
  expect(channel("E-mail").querySelector("input")!.value).toBe("Volte {{buyerName}}");
  await act(async () => button("Lembrete de 72 horas").click());
  expect(channel("WhatsApp").querySelector("textarea")!.value).toBe("Compartilhado {{link}}");
  await act(async () => button("Lembrete de 24 horas").click());
  expect(channel("WhatsApp").querySelector("textarea")!.value).toBe("Volte {{buyerName}} {{link}}");
  expect(api.saveRecoveryStep).not.toHaveBeenCalled();
});
