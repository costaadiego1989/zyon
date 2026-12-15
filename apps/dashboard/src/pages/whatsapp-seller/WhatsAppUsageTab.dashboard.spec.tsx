import React from "react";
import { it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { WhatsAppUsageTab } from "./WhatsAppUsageTab.js";
it("WPP-06 usage distinguishes the period, unit and merchant cost", () => {
  const date = "2026-12-02T15:00:00Z";
  const vm = {
    period: "month",
    data: {
      period: { from: "2026-12-01T15:00:00Z", to: date },
      fetchedAt: date,
      messages: { available: true, sent: 20, delivered: 15 },
      currency: "BRL",
      pricing: { categories: [], available: true, cost: 15.5 },
      processing: { received: 1, processed: 1, pending: 0, failed: 0 },
    },
  };
  const html = renderToStaticMarkup(
    <WhatsAppUsageTab
      vm={vm as unknown as React.ComponentProps<typeof WhatsAppUsageTab>["vm"]}
    />
  );
  for (const value of [
    "01/12/2026",
    "02/12/2026",
    "mensagens",
    "15,50",
    "assinatura Zyon",
  ])
    expect(html).toContain(value);
});
