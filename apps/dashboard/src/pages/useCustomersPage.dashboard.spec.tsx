/** @vitest-environment jsdom */
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { it, expect, vi, afterEach, beforeEach } from "vitest";
import { ApiContext, type DashboardApi } from "../hooks/useApi.js";
import type { MerchantProfile } from "../api/types.js";
import { useCustomersPage } from "./useCustomersPage.js";

let vm: ReturnType<typeof useCustomersPage>;
const rootForTest = () => createRoot(document.createElement("div"));
let root: ReturnType<typeof rootForTest>;
function View({ id }: { id: string }) {
  vm = useCustomersPage({ me: { id } as MerchantProfile, apiBaseUrl: "" });
  return null;
}
const api = { searchCustomers: vi.fn(), getCustomerMetrics: async () => ({}) };
async function show(id: string) {
  await act(async () =>
    root.render(
      <ApiContext.Provider value={api as unknown as DashboardApi}>
        <View id={id} />
      </ApiContext.Provider>
    )
  );
  await act(async () => {
    await vi.advanceTimersByTimeAsync(300);
  });
}
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  api.searchCustomers.mockReset();
  root = rootForTest();
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
});
it("CLI-02 requests server page then resets after a filter change", async () => {
  api.searchCustomers.mockResolvedValue({ data: [], total: 34 });
  await show("a");
  act(() => vm.setPage(3));
  await show("a");
  expect(api.searchCustomers).toHaveBeenLastCalledWith(expect.anything(), 3);
  act(() => vm.update({ term: "Ana" }));
  await show("a");
  expect(api.searchCustomers).toHaveBeenLastCalledWith(
    expect.objectContaining({ term: "Ana" }),
    1
  );
});
it("OBS-06 ignores late responses after filter and shop changes", async () => {
  let resolve!: (value: unknown) => void;
  api.searchCustomers
    .mockReturnValueOnce(
      new Promise((r) => {
        resolve = r;
      })
    )
    .mockResolvedValue({ data: [], total: 21 });
  await show("a");
  act(() => vm.update({ term: "outro" }));
  await show("b");
  await act(async () => resolve({ data: [], total: 81 }));
  expect(vm.total).toBe(21);
});
