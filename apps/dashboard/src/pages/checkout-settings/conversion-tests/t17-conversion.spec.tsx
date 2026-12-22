/** @vitest-environment jsdom */
import { act } from "react";
import { it, expect, vi } from "vitest";
import { settingsFixture } from "./settings-fixture.js";
import { editConversion, applyStrategyToBoth } from "../lib/draft.js";
vi.mock("../../../hooks/useErrorReporter.js", () => ({ useErrorReporter: () => ({ reportError: vi.fn() }) }));
vi.mock("../../../components/Toast.js", () => ({ showToast: vi.fn() }));
const first = editConversion({}, "storefront", { strategy: "ticket" });
it("T17-C25-save chosen strategy and reopen", async () => {
  const f = await settingsFixture();
  await act(() => f.vm.patchDraft({ conversion: first }));
  await act(() => f.vm.save());
  await act(() => f.vm.load());
  expect(f.vm.draft?.conversion).toEqual(first);
  expect(f.vm.dirty).toBe(false);
});
it("T17-C28-save a single channel after shared strategy", async () => {
  const f = await settingsFixture();
  const both = applyStrategyToBoth(first, "storefront");
  await act(() => f.vm.patchDraft({ conversion: both }));
  await act(() => f.vm.save());
  await act(() => f.vm.patchDraft({ conversion: editConversion(both, "storefront", { strategy: "balanced" }) }));
  await act(() => f.vm.save());
  expect(f.writes[1]?.conversion?.whatsapp).toBeUndefined();
  await act(() => f.vm.load());
  expect(f.vm.draft?.conversion.whatsapp?.strategy).toBe("ticket");
  expect(f.vm.draft?.conversion.storefront?.strategy).toBe("balanced");
});
it("T17-C70-save blocks stale revision and offers reload", async () => {
  const f = await settingsFixture();
  await act(() => f.vm.patchDraft({ conversion: first }));
  f.conflict();
  await act(() => f.vm.save());
  expect(f.writes).toHaveLength(0);
  expect(f.vm.reloadRequired).toBe(true);
  expect(f.vm.draft?.conversion).toEqual(first);
  await act(() => f.vm.load());
  expect(f.vm.reloadRequired).toBe(false);
});
it("T17-C71-retry preserves unsaved draft", async () => {
  const f = await settingsFixture();
  await act(() => f.vm.patchDraft({ conversion: first }));
  f.fail(true);
  await act(() => f.vm.save());
  expect(f.writes).toHaveLength(0);
  expect(f.vm.draft?.conversion).toEqual(first);
  expect(f.vm.message?.kind).toBe("error");
  f.fail(false);
  await act(() => f.vm.save());
  expect(f.writes).toEqual([{ conversion: first }]);
});
