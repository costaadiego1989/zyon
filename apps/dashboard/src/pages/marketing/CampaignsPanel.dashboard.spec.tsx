/** @vitest-environment jsdom */
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { it, expect, vi, afterEach, beforeEach } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { CampaignCapacity } from "./MetaGuide.js";
import { CampaignsPanel } from "./CampaignsPanel.js";
import {
  WHATSAPP_META_BILLING_URL,
  WHATSAPP_META_PRICING_URL,
} from "../../lib/whatsapp-billing.js";
const vm = vi.hoisted(() => ({
  list: [
    {
      id: "one",
      status: "draft",
      name: "Oferta",
      updatedAt: "2026-12-01T12:00:00Z",
    },
  ],
  editing: false,
  save: vi.fn(),
  create: vi.fn(),
}));
vi.mock("./useMarketingCampaigns.js", () => ({
  useMarketingCampaigns: () => vm,
}));
let root: ReturnType<typeof createRoot>;
const render = () =>
  act(() => root.render(<CampaignsPanel apiBaseUrl="" onSettings={vi.fn()} />));
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vm.editing = false;
  root = createRoot(document.body.appendChild(document.createElement("div")));
  render();
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});
it("MKT-01 keeps creation and table before billing", () => {
  expect(document.querySelector("header")?.textContent).toContain(
    "Criar campanha"
  );
  expect(
    document
      .querySelector("table")!
      .compareDocumentPosition(document.querySelector("aside")!) &
      Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy();
});
it("MKT-02 distinguishes Meta delivery costs", () =>
  expect(document.querySelector("aside")?.textContent).toMatch(
    /mensagem promocional entregue.*separado da assinatura Zyon/
  ));
it("MKT-03 directs billing and pricing to separate destinations", () => {
  expect(
    Array.from(document.querySelectorAll<HTMLAnchorElement>("aside a")).map(
      (a) => a.href
    )
  ).toEqual([WHATSAPP_META_BILLING_URL, WHATSAPP_META_PRICING_URL]);
  expect(document.querySelector("aside")?.textContent).toContain(
    "conta WhatsApp Business desta loja"
  );
});
it("MKT-04 retains unsaved editor input after external billing", () => {
  vm.editing = true;
  render();
  const dialog = document.querySelector('[role="dialog"]')!;
  const input = dialog.querySelector("input")!;
  act(() => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )!.set!.call(input, "Oferta local");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const link = dialog.querySelector<HTMLAnchorElement>("aside a")!;
  expect(link.target).toBe("_blank");
  expect(link.rel).toContain("noopener");
  link.addEventListener("click", (e) => e.preventDefault());
  act(() => link.click());
  render();
  expect(
    document.querySelector<HTMLInputElement>('[role="dialog"] input')?.value
  ).toBe("Oferta local");
  expect(vm.save).not.toHaveBeenCalled();
});

it("estimates whole deliveries without rounding a partial message up", () => {
  const estimate = (unit: string) =>
    renderToStaticMarkup(<CampaignCapacity budget="10" unit={unit} />);
  expect(estimate("0,30")).toContain("33 mensagens");
  expect(estimate("10")).toContain("1 mensagem");
  expect(estimate("11")).toContain("menor que o custo");
  expect(estimate("0")).toContain("Preencha");
});


it("displays a fully refunded order as zero and separates missing attribution", () => {
  const report = {
    selected:1, eligible:1, excluded:{}, reservedCents:20, counts:{delivered:1,unknown:0},
    attributedRevenueCents:0 as number | null,
    attribution: {currency:"BRL", windowHours:168, firstPaidAt:"2026-12-21T12:00:00Z",lastPaidAt:"2026-12-21T12:00:00Z",
      totalCents:0,orders:[{orderId:"order-123",paidAt:"2026-12-21T12:00:00Z",grossCents:2400,refundedCents:2400,netCents:0}]},
  };
  const selected = {selected:"one",campaign:{id:"one",name:"Oferta",body:"Exemplo",status:"completed",
      budgetCents:500,maxUnitCostCents:20,templateStatus:"approved",templateName:"test",version:1,approvedVersion:1},report};
  Object.assign(vm,selected);
  try {
    render();
    const summary = document.querySelector(".marketing-revenue")?.textContent;
    expect(summary).toContain("order-123");
    expect(summary).toMatch(/0,00/);
    expect(summary).toContain("168 horas");
    report.attributedRevenueCents = null;
    render();
    expect(document.querySelector(".marketing-revenue")).toBeNull();
    expect(document.body.textContent).toContain("Receita atribuída indisponível");
  } finally {
    for (const field of Object.keys(selected)) Reflect.deleteProperty(vm,field);
  }
});
