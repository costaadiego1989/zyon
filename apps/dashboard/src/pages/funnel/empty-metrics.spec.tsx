import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { it, expect } from "vitest";
import { FunnelMetrics } from "./components/FunnelMetrics.js";
import { ConversionFunnel } from "../overview/components/ConversionFunnel.js";

it("never invents a conversion percentage for a missing denominator", () => {
  const html = renderToStaticMarkup(<ConversionFunnel title="Funil" steps={[{label:"Início", value:0}, {label:"Fim", value:0}]} />);
  expect(html).toContain("— total");
  expect(html).not.toContain("% conversão");
});
it("hides elapsed time without a conversion, even when a partial transition has time", () => {
  const metrics = (overallConversion: number) => renderToStaticMarkup(<FunnelMetrics data={{
    totalSessions: 2, overallConversion, period: { from:"", to:"" }, steps: [], bottleneck: null,
    transitions: [{from:"visit",to:"cart",rate:50,dropOff:50,avgTimeSeconds:93}],
  }} />);
  expect(metrics(0)).not.toContain("1m 33s");
  expect(metrics(50)).toContain("1m 33s");
});
