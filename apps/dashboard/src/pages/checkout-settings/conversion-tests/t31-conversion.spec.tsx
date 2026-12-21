/** @vitest-environment jsdom */
import React, { act } from "react";
import { it, expect, vi } from "vitest";
import { settingsFixture, me } from "./settings-fixture.js";
import { CheckoutSettingsPage } from "../CheckoutSettingsPage.js";
vi.mock("../../../hooks/useErrorReporter.js", () => ({ useErrorReporter: () => ({ reportError: vi.fn() }) }));
vi.mock("../../../components/UnsavedChanges.js", () => ({ useUnsavedChanges: vi.fn() }));
it("T31-C49-preview edited policy and close without publishing", async () => {
  const fixture = await settingsFixture(
    <CheckoutSettingsPage me={me} apiBaseUrl="https://api.example.test" />
  );
  const tabs = Array.from(document.querySelectorAll<HTMLElement>("[role=tab]"));
  const click = (name: string) =>
    act(async () => {
      Array.from(document.querySelectorAll("button"))
        .find((b) => b.textContent === name)!
        .click();
    });
  await act(() => tabs[3]!.click());
  await click("Ativar recomendados");
  await click("Abrir prévia");
  expect(fixture.previews).toMatchObject([
    { channel: "storefront", policy: { intelligent: true, features: { reviews: true } } },
  ]);
  expect(document.body.textContent).toContain("produto disponível");
  await click("Fechar prévia");
  expect(document.body.textContent).not.toContain("produto disponível");
  expect(document.querySelectorAll("[role=switch][aria-checked=true]")).toHaveLength(9);
  expect(fixture.writes).toEqual([]);
});
