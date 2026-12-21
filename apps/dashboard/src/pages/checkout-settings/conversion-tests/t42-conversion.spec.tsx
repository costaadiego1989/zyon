/** @vitest-environment jsdom */
import React, { act } from "react";
import { it, expect, vi } from "vitest";
import { mount, me } from "./settings-fixture.js";
import { ConversionSettings } from "../components/ConversionSettings.js";
import { ApiContext } from "../../../hooks/useApi.js";
import { rangeFor } from "../../finance/period.js";
const render = async (role: "OWNER" | "STAFF") => {
  const getCheckoutConversion = vi.fn(async () => ({
    sessions: 4,
    orders: 2,
    conversionRate: 0.5,
    acceptanceRate: 0.25,
    averageCents: 3750,
  }));
  await mount(
    <ApiContext.Provider value={{ getCheckoutConversion } as never}>
      <ConversionSettings
        me={{ ...me, role }}
        value={{}}
        disabled={false}
        onChange={() => {}}
      />
    </ApiContext.Provider>
  );
  return getCheckoutConversion;
};
it("T42-C53-summary opens finance reports for the same dates", async () => {
  const read = await render("OWNER");
  expect(read).toHaveBeenCalledWith("shop", rangeFor("30d"));
  expect(document.body.textContent).toContain("50%");
  expect(document.body.textContent).toContain("25%");
  expect(document.body.textContent).toContain("37,50");
  const link = Array.from(document.querySelectorAll("a")).find(
    (a) => a.textContent === "Ver em Relatórios"
  )!;
  await act(async () => {
    link.click();
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
  expect(location.hash).toBe(
    "#finance?tab=reports&" + new URLSearchParams(rangeFor("30d"))
  );
});
it("T42-C53-no access to finance metrics for staff", async () => {
  const read = await render("STAFF");
  expect(read).not.toHaveBeenCalled();
  expect(document.body.textContent).not.toContain("Ver em Relatórios");
});
