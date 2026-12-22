/** @vitest-environment jsdom */
import React, { act } from "react";
import { it, expect, vi } from "vitest";
import { settingsFixture, me } from "./settings-fixture.js";
import { CheckoutSettingsPage } from "../CheckoutSettingsPage.js";
vi.mock("../../../hooks/useErrorReporter.js", () => ({ useErrorReporter: () => ({ reportError: vi.fn() }) }));
vi.mock("../../../components/UnsavedChanges.js", () => ({ useUnsavedChanges: vi.fn() }));
it("T19-C1-fourth tab shows both channels and eight independent controls", async () => {
  await settingsFixture(<CheckoutSettingsPage me={me} apiBaseUrl="https://api.example.test" />);
  const tabs = Array.from(document.querySelectorAll<HTMLElement>("[role=tab]"));
  expect(tabs.map((t) => t.textContent)).toEqual(["Quando ajudar", "Descontos", "Regras avançadas", "Conversão"]);
  await act(() => tabs[3]!.click());
  const button = (text: string) =>
    Array.from(document.querySelectorAll("button")).find((b) => b.textContent === text)!;
  expect(button("Vitrine").getAttribute("aria-pressed")).toBe("true");
  expect(document.querySelectorAll("[role=switch]")).toHaveLength(9);
  await act(() => button("Ativar recomendados").click());
  expect(document.querySelectorAll("[role=switch][aria-checked=true]")).toHaveLength(9);
  await act(() => button("WhatsApp").click());
  expect(document.querySelectorAll("[role=switch][aria-checked=false]")).toHaveLength(9);
});
