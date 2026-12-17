import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { CurrentPlanCard } from "./components/CurrentPlanCard.js";

it.each([
  [null, 763980, "ESTIMATIVA ANUAL", "7.639,80"],
  [null, 898800, "ESTIMATIVA ANUAL", "8.988,00"],
  [null, 719040, "ESTIMATIVA ANUAL", "7.190,40"],
  [650000, 763980, "VALOR ANUAL", "6.500,00"],
  [0, 763980, "VALOR ANUAL", "0,00"],
  [null, undefined, "VALOR ANUAL", "Valor indispon?vel"],
] as const)("shows contract %s with annual offer %s", (contract, offer, label, amount) => {
  const html = renderToStaticMarkup(<CurrentPlanCard planName="Scale" monthlyPrice={749} billingCycle="annual"
    billingAmountCents={contract} annualOfferCents={offer} transactionFeeCents={99}
    nextBillingDate={null} daysRemaining={null} status="active" cancelAtPeriodEnd={false} onManage={() => {}} />);
  expect(html).toContain(label);
  expect(html).toContain(amount);
  expect(html).not.toContain("749,00");
});
