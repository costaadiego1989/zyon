/** @vitest-environment jsdom */
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { expect, it, afterEach } from "vitest";
import { ApiContext, type DashboardApi } from "../../hooks/useApi.js";
import { RecoveryAttemptsPanel } from "./RecoveryAttemptsPanel.js";

let root: Root;
let host: HTMLElement;
const at = "2026-12-21T13:00:00.000Z";
const message = { id: "msg", correlation_id: "first", channel: "whatsapp_template", status: "accepted",
  template_revision: 2, template_source: "step", recipient: "+5511999991111", body: "Olá, Ana",
  created_at: at, sent_at: at, delivered_at: null, read_at: null };

async function open(messages: object[]) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const row = { id: "first", session_id: "session", customer: { name: "Ana", phone: message.recipient },
    status: "sent", channel: message.channel, sent_at: at, created_at: at };
  const api = {
    async getCartRecoveryAttemptPage() { return { data: [row], total: 1 }; },
    async getCartRecoveryAttempt() { return { ...row, strategy: "offer_coupon", messages,
      follow_ups: [{ id: "follow", step: 1, status: "sent", due_at: at, sent_at: at, channel: "email" }] }; },
  };
  await act(async () => root.render(<ApiContext.Provider value={api as unknown as DashboardApi}>
    <RecoveryAttemptsPanel />
  </ApiContext.Provider>));
  const trigger = host.querySelector<HTMLButtonElement>('button[aria-label="Ver detalhes de Ana"]')!;
  trigger.focus();
  await act(async () => trigger.click());
  return document.querySelector(".recovery-attempt-detail")!;
}

afterEach(() => { act(() => root.unmount()); host.remove(); });

it("Zyon_REC_10", async () => {
  const detail = await open([message]);
  const first = detail.querySelector(".recovery-message-detail")!;
  expect(first.textContent).toContain("Versão 2");
  expect(first.textContent).toContain("Enviado ao provedor");
  expect(first.textContent).toContain("10:00:00");
  expect(first.textContent).toContain("(11) 99999-1111");
  expect(first.textContent).not.toMatch(/Entregue|Lido|\+55/);
  expect(first.textContent?.match(/Ainda sem confirmação/g)).toHaveLength(2);
  expect(detail.textContent).toContain("Lembrete de 24 horas");
});

it("shows only evidenced receipts and distinguishes historical and shared templates", async () => {
  const detail = await open([{ ...message, template_source: null, template_revision: null, read_at: at, status: "read" },
    { ...message, id: "reminder", correlation_id: "follow", channel: "email", recipient: "ana@example.invalid",
      template_source: "legacy", template_revision: null, body: "Retome a compra" }]);
  const [first, second] = Array.from(detail.querySelectorAll(".recovery-message-detail"));
  expect(first.textContent).toContain("Versão não registrada");
  expect(first.textContent).toContain("Lido");
  expect(first.textContent).toContain("EntregaAinda sem confirmação");
  expect(second.textContent).toContain("Modelo compartilhado");
  expect(second.textContent).toContain("Retome a compra");
  expect(second.textContent).not.toContain("Lido");
});

it("rejects invalid versions and unsubstantiated statuses", async () => {
  const detail = await open([{ ...message, template_revision: -1, status: "read" }]);
  const first = detail.querySelector(".recovery-message-detail")!;
  expect(first.textContent).toContain("Versão não registrada");
  expect(first.textContent).not.toMatch(/Entregue|Lido|Versão -1/);
});
