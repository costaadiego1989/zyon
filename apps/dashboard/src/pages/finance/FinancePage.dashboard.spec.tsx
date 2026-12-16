import { renderToStaticMarkup } from "react-dom/server";
import { test, expect } from "vitest";
import { FinanceInsights } from "./FinanceInsights.js";
const period = {
  from: "2026-11-01",
  to: "2026-11-01",
  time_zone: "America/Sao_Paulo",
};
const series = {
  period,
  net_brl: 120,
  series: [{ date: period.from, net_brl: 120 }],
};
test("FIN-01 FIN-02 FIN-04 FIN-05 comparative chart includes dates and zero denominator", () => {
  const html = renderToStaticMarkup(
    <FinanceInsights
      summary={
        {
          comparison: {
            current: series,
            previous: { ...series, net_brl: 0 },
            change_brl: 120,
            change_percent: null,
          },
        } as never
      }
    />
  );
  expect(html.match(/class="finance-page__panel-header"/g)).toHaveLength(3);
  expect(html).toContain("01/11/2026");
  expect(html).toContain("120,00");
  expect(html).toContain("polyline");
  expect(html).toContain("Variação</dt><dd>Indisponível");
});
test("FIN-03 FIN-07 provider evidence and missing data", () => {
  const html = renderToStaticMarkup(
    <FinanceInsights
      summary={
        {
          cash: {
            received_brl: 10,
            items: [
              {
                provider: "asaas",
                kind: "received",
                date: period.from,
                amount_brl: 10,
              },
            ],
          },
        } as never
      }
    />
  );
  expect(html).toContain("asaas");
  expect(html).toContain("10,00");
  expect(html).toContain("Tarifas do provedor</dt><dd>Indisponível");
});
test("FIN-06 method and base are explicit", () => {
  const html = renderToStaticMarkup(
    <FinanceInsights
      summary={
        {
          projections: {
            reference: period.from,
            month: { days: 7, closing_brl: 999 },
          },
        } as never
      }
    />
  );
  expect(html).toContain("999,00");
  expect(html).toContain("7 dias completos");
  expect(html).toContain("Histórico insuficiente");
});
