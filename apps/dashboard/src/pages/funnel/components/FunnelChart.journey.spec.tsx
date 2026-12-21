// @vitest-environment jsdom
import type { JourneyMetrics } from "@zyon/shared-types";
import { afterEach, expect, test } from "vitest";
import { ui } from "../../meta-ads-agent/test-helpers.js";
import { FunnelChart } from "./FunnelChart.js";
let screen: ReturnType<typeof ui>;
afterEach(() => screen.close());

const stageNames = ["entry","product_viewed","cart_added","checkout_started","payment_selected","payment_confirmed"] as const;
const data: JourneyMetrics = {
  totalJourneys: 3, convertedJourneys: 1, conversionPercent: 100/3, paidOrders: 1, partial: false, windowHours: 168,
  steps: stageNames.map((name, index) => ({ name, label: ["Entrada","Produto","Carrinho","Checkout","Seleção","Pago"][index],
    count: [3,1,0,1,0,1][index], percentage: [100,33,0,33,0,33][index] })),
  transitions: [{from:"cart_added",to:"checkout_started",advanced:0,rate:null,dropOff:null,avgTimeSeconds:null}],
  bottleneck:null,
};

test("six real events with omitted cart and payment selection do not imply a lost checkout", async () => {
  screen = ui();
  await screen.render(<FunnelChart metrics={data} abandonment={{inferredExits:0,recoverableCarts:0}}/>);
  const rows = Array.from(screen.container.querySelectorAll<HTMLElement>("[data-funnel-stage]"));
  expect(rows.map(row => row.dataset.funnelStage)).toEqual(stageNames);
  expect(rows.map(row => row.querySelector("strong")?.textContent)).toEqual(["3","1","0","1","0","1"]);
  expect(screen.container.textContent).not.toMatch(/saiu|NaN|Infinity/);
  expect(rows[2].textContent).toContain("—");
});
test("observed bottleneck, inferred exits and recoverable carts remain separate", async () => {
  screen = ui();
  const gap = {from:"entry",to:"product_viewed",advanced:1,rate:100/3,dropOff:200/3,avgTimeSeconds:25} as const;
  await screen.render(<FunnelChart metrics={{...data,transitions:[gap],bottleneck:gap}}
    abandonment={{inferredExits:8,recoverableCarts:2}}/>);
  const diagnosis = screen.container.querySelector('[aria-label="Diagnóstico da jornada"]')!.textContent;
  expect(diagnosis).toMatch(/Entrada.*Produto.*66,7%/);
  expect(diagnosis).toMatch(/Saídas inferidas.*8/);
  expect(diagnosis).toMatch(/Carrinhos recuperáveis.*2/);
});
