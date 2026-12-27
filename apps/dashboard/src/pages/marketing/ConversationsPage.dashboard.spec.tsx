/** @vitest-environment jsdom */
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { it, expect, vi, afterEach, beforeEach } from "vitest";
import { ConversationsPage } from "./ConversationsPage.js";
import { readFileSync } from "node:fs";
const css = readFileSync("src/pages/marketing/marketing.css", "utf8");

const item = {
  contactName: "Ana",
  preview: "Qual é o prazo?",
  channel: "whatsapp",
  mode: "ai",
  updatedAt: "2026-12-01T10:00:00Z",
  id: "first",
};
const api = {
  conversations: vi.fn(async ({ offset }: { offset: number }) => ({
    total: 30,
    items: [offset ? { ...item, id: "next", contactName: "Bruna" } : item],
  })),
  conversation: vi.fn(async () => ({
    conversation: { ...item, id: "next" },
    messages: [],
    contact: null,
  })),
};
vi.mock("../../api/marketing.js", () => ({ marketingApi: () => api }));
let host: HTMLElement;
let root: Root;
async function settle() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(300);
  });
}
async function click(selector: string) {
  act(() => host.querySelector<HTMLButtonElement>(selector)!.click());
  await settle();
}
beforeEach(async () => {
  vi.useFakeTimers();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  root = createRoot(host);
  await act(async () =>
    root.render(<ConversationsPage me={null} apiBaseUrl="" />)
  );
  await settle();
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
});
it("CON-01 contact, channel, latest preview, timestamp and mode", () => {
  const row = host.querySelector(".marketing-thread")!;
  for (const text of ["Ana", "WhatsApp", "Qual é o prazo?", "IA"])
    expect(row.textContent).toContain(text);
  expect(row.querySelector("time")?.dateTime).toBe(item.updatedAt);
});
async function next() {
  const tab = Array.from(host.querySelectorAll("button")).find(
    (b) => b.textContent?.trim() === "WhatsApp"
  )!;
  act(() => tab.click());
  await settle();
  await click('[aria-label="Próxima página"]');
}
it("CON-02 channel remains active on second page", async () => {
  await next();
  expect(api.conversations).toHaveBeenLastCalledWith(
    expect.objectContaining({ channel: "whatsapp", offset: 25, limit: 25 })
  );
  expect(host.querySelector(".marketing-thread")?.textContent).toContain(
    "Bruna"
  );
});
it("CON-03 back retains second page and filter", async () => {
  await next();
  await click(".marketing-thread");
  await click(".marketing-back");
  expect(host.querySelector(".marketing-thread")?.textContent).toContain(
    "Bruna"
  );
  expect(host.querySelector(".ui-pagination__current")?.textContent).toContain(
    "Página 2"
  );
  expect(api.conversations).toHaveBeenLastCalledWith(
    expect.objectContaining({ channel: "whatsapp", offset: 25 })
  );
});
it("CON-04 back and heading are separate and spaced", async () => {
  await next();
  await click(".marketing-thread");
  expect(
    host.querySelector(".marketing-back + .marketing-thread-header h2")
  ).toBeTruthy();
  const style = document.createElement("style");
  style.textContent = css;
  document.head.append(style);
  document.body.append(host);
  try {
    expect(
      getComputedStyle(host.querySelector(".marketing-back")!).marginBottom
    ).toBe("16px");
  } finally {
    style.remove();
    host.remove();
  }
});

it("CON-05 keeps the reply divider and textarea at full thread width", async () => {
  await click(".marketing-thread");
  const style = document.createElement("style");
  style.textContent = css;
  document.head.append(style);
  document.body.append(host);
  try {
    const reply = host.querySelector(".marketing-reply")!;
    expect(getComputedStyle(reply).maxWidth).toBe("none");
    expect(getComputedStyle(reply).width).toBe("100%");
    expect(getComputedStyle(reply.querySelector("textarea")!).width).toBe("100%");
  } finally {
    style.remove();
    host.remove();
  }
});


it.each([
  ["seller-1", 60000, "2 × Camisa"],
  ["seller-1", -1, "Carrinho indisponível"],
  ["seller-2", 60000, null],
] as const)("CON-06 scoped handoff for %s with expiry %d", async (assignee, expiry, expected) => {
  const value = {
    conversation: { ...item, id:"next", mode:"human", assignedUserId:assignee,
      lastInboundAt:new Date().toISOString(),pendingQuestion:"Qual o prazo?" },
    cart: { source:"whatsapp",updatedAt:new Date().toISOString(),expiresAt:new Date(Date.now()+expiry).toISOString(),
      items:[{name:"Camisa",variant:"Azul",quantity:2}],totalCents:2400 },
    contact:null,messages:[] as never[],
  };
  api.conversation.mockResolvedValueOnce(value);
  await act(async () => root.render(<ConversationsPage me={{user_id:"seller-1"} as never} apiBaseUrl=""/>));
  await next();
  await click(".marketing-thread");
  const summary = host.querySelector(".marketing-handoff");
  if (expected === null) expect(summary).toBeNull();
  else {
    expect(summary?.textContent).toContain(expected);
    expect(summary?.textContent).toContain("Qual o prazo?");
    if (expiry>0) expect(summary?.textContent).toMatch(/Azul.*24,00/);
    else expect(summary?.textContent).not.toContain("Camisa");
  }
});


it("CON-07 site payment status expires even before the next poll", async () => {
  const value = {
    conversation: { ...item, id:"next", channel:"site", mode:"human", assignedUserId:"seller-1", lastInboundAt:new Date().toISOString() },
    cart: { source:"site",stage:"pending_payment",updatedAt:new Date().toISOString(),expiresAt:new Date(Date.now()+1800).toISOString(),
      items:[{name:"Camisa",variant:"Azul",quantity:2}],totalCents:2400 },
    contact:null,messages:[] as never[],
  };
  api.conversation.mockResolvedValueOnce(value);
  await act(async () => root.render(<ConversationsPage me={{user_id:"seller-1"}} apiBaseUrl=""/>));
  await next();
  await click(".marketing-thread");
  const summary = () => host.querySelector(".marketing-handoff")?.textContent;
  expect(summary()).toContain("Carrinho da vitrine");
  expect(summary()).toContain("Pagamento pendente");
  await act(async () => { await vi.advanceTimersByTimeAsync(1801); });
  expect(summary()).toContain("Carrinho indisponível");
  expect(summary()).not.toContain("Camisa");
});
