// @vitest-environment jsdom
import React, { act } from "react";
import { expect, it, vi } from "vitest";
import { ui } from "../meta-ads-agent/test-helpers.js";
import { useExperimentsPage } from "./hooks/useExperimentsPage.js";

const records = [
  { id: "history", name: "Verão", status: "archived" },
  { id: "owned", name: "Experimento QA E2E", status: "draft" },
];
const api = {
  getExperiments: async () => records,
  getExperimentResults: vi.fn().mockResolvedValue(undefined),
  archiveExperiment: vi.fn(),
};
vi.mock("../../hooks/useApi.js", () => ({ useApi: () => api }));
const me = { id: "merchant" } as never;

it("keeps archived tests out of the default list and details regardless of names", async () => {
  let vm!: ReturnType<typeof useExperimentsPage>;
  function Harness() { vm = useExperimentsPage({ me }); return null; }
  const view = ui();
  try {
    await view.render(<Harness />);
    expect(vm.experiments.map(e => e.id)).toEqual(["owned"]);
    expect(vm.selectedExperiment?.id).toBe("owned");
    expect(api.getExperimentResults).not.toHaveBeenCalledWith("history");
    await act(async () => vm.setFilterStatus("archived"));
    expect(vm.experiments.map(e => e.id)).toEqual(["history"]);
    await act(async () => vm.setSelectedId("history"));
    expect(vm.selectedExperiment?.id).toBe("history");
    await act(async () => vm.setFilterStatus("unarchived"));
    expect(vm.selectedExperiment).toBeNull();
    await act(async () => vm.setFilterStatus("all"));
    expect(vm.experiments).toHaveLength(2);
    await act(async () => vm.requestArchive("owned"));
    await act(async () => vm.cancelArchive());
    expect(api.archiveExperiment).not.toHaveBeenCalled();
    await act(async () => vm.setFilterStatus("unarchived"));
    api.archiveExperiment.mockResolvedValueOnce({ ...records[1], status: "archived" });
    await act(async () => vm.requestArchive("owned"));
    await act(async () => vm.confirmArchive());
    expect(api.archiveExperiment).toHaveBeenCalledExactlyOnceWith("owned");
    expect(vm.experiments).toHaveLength(0);
    await act(async () => vm.setFilterStatus("archived"));
    expect(vm.experiments).toHaveLength(2);
  } finally { await view.close(); }
});
