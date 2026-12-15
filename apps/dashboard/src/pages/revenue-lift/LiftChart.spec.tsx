import { test, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { LiftChart } from "./LiftChart.js";
for (const ready of [false, true])
  test("MEM-01 MEM-03 MEM-04 evidence " + ready, () => {
    const group = {
      sessions: 40,
      orders: 4,
      revenueCents: 10000,
      avgRevenueCents: 250,
    };
    const html = renderToStaticMarkup(
      <LiftChart
        summary={
          {
            periodDays: 7,
            holdout: group,
            treatment: group,
            dataQuality: { status: ready ? "ready" : "insufficient_data" },
            estimatedRevenueDifferenceCents: 2300,
          } as never
        }
        trend={{
          periodDays: 7,
          trend: [
            {
              date: "2026-12-01",
              liftPercent: ready ? -2 : null,
              estimatedDifferenceCents: ready ? -200 : null,
            },
          ] as never,
        }}
      />
    );
    expect(html).toContain("7 dias");
    expect(html).toContain("Controle");
    expect(html).toContain("01/12/2026");
    expect(html.includes("23,00")).toBe(ready);
    expect(html.includes("<rect")).toBe(ready);
    if (!ready) expect(html).toContain("Amostra insuficiente");
  });
