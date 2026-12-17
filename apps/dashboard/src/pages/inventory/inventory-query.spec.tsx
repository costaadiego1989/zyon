// @vitest-environment jsdom
import React, { act } from "react";
import { it, expect, vi } from "vitest";
import { useInventoryPage } from "./useInventoryPage.js";
import { ui } from "../meta-ads-agent/test-helpers.js";
const empty = async () => [];
const api = {
  listInventoryItems: vi.fn(), listMovements: empty, listAlerts: empty, getInventorySummary: empty,
  listLocations: empty, getErpConnections: empty,
};
vi.mock("../../hooks/useApi.js", () => ({ useApi: () => api }));
const me = { id: "shop" } as never;
function Harness({ search }: { search: string }) {
  const vm = useInventoryPage({ me, search, page: 1, pageSize: 10 });
  return <output>{vm.itemTotal} {vm.items[0]?.sku}</output>;
}
it("finds SKUs beyond the first 50 records and ignores stale responses", async () => {
  const view = ui();
  let complete!: (value: unknown) => void;
  api.listInventoryItems.mockReturnValueOnce(new Promise(resolve => { complete = resolve; }))
    .mockResolvedValueOnce({ items: [{ sku: "SKU-51" }], total: 1 });
  try {
    await view.render(<Harness search="" />);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    await view.render(<Harness search="SKU-51" />);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 300)); });
    expect(api.listInventoryItems).toHaveBeenLastCalledWith("shop", expect.objectContaining({ search: "SKU-51", page: 1, pageSize: 10 }));
    await act(async () => { complete({ items: [{ sku: "SKU-01" }], total: 51 }); });
    expect(document.querySelector("output")?.textContent).toContain("1 SKU-51");
  } finally { await view.close(); }
});
