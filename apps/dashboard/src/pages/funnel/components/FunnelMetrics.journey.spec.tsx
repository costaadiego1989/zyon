// @vitest-environment jsdom
import type { JourneyMetrics } from "@zyon/shared-types";
import { afterEach, expect, test } from "vitest";
import { ui } from "../../meta-ads-agent/test-helpers.js";
import { FunnelMetrics } from "./FunnelMetrics.js";

let screen: ReturnType<typeof ui>;
afterEach(() => screen.close());
const metrics: JourneyMetrics = {
  totalJourneys:3, convertedJourneys:1, paidOrders:2, conversionPercent:100/3,
  partial:false, windowHours:168, steps:[], transitions:[], bottleneck:null,
};
const props = {
  metrics, registration: { registrations:2, registrationPercent:200/3 },
  timeZone:"America/Sao_Paulo", processedAt:"2026-12-01T15:30:00Z",
};
const card = (label:string) => Array.from(screen.container.querySelectorAll("article"))
  .find(el => el.querySelector(".stat-card__label")?.textContent === label)?.textContent;

test("Zyon_FUN_10", async () => {
  screen=ui();
  await screen.render(<FunnelMetrics {...props} previous={{...metrics, totalJourneys:4,conversionPercent:25}}/>);
  expect(card("Conversão em venda")).toContain("33,3%");
  expect(card("Jornadas convertidas")).toContain("1 de 3");
  expect(card("Pedidos pagos")).toContain("2");
  expect(card("Cadastro concluído")).toMatch(/66,7%.*2 de 3/);
  expect(screen.container.textContent).toMatch(/Período anterior.*25%/);
  expect(screen.container.textContent).not.toContain("Resultado parcial");
});
test("Zyon_FUN_17", async () => {
  screen=ui();
  await screen.render(<FunnelMetrics {...props} metrics={{...metrics,partial:true}}/>);
  const text=screen.container.textContent;
  expect(text).toContain("Resultado parcial");
  expect(text).toMatch(/168 horas.*entrada/);
  expect(text).toContain("America/Sao_Paulo");
  expect(text).toMatch(/01\/12\/2026.*12:30/);
});
test("Zyon_SAFE_06", async () => {
  screen=ui();
  const empty={...metrics,totalJourneys:0,convertedJourneys:0,paidOrders:0,conversionPercent:null};
  await screen.render(<FunnelMetrics {...props} metrics={empty} processedAt={null}
    registration={{registrations:0,registrationPercent:null}}/>);
  expect(card("Conversão em venda")).toContain("—");
  expect(card("Cadastro concluído")).toContain("—");
  expect(screen.container.textContent).toContain("Nenhuma jornada");
  expect(screen.container.textContent).toContain("Aguardando sincronização");
  expect(screen.container.textContent).not.toMatch(/%|NaN|Infinity/);
});
