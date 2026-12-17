// @vitest-environment jsdom
import { act } from "react";
import { vi, it, expect } from "vitest";
import { ui } from "./meta-ads-agent/test-helpers.js";
import { useCrossSellPage } from "./cross-sell/useCrossSellPage.js";
const api = { getCrossSellConfig: vi.fn(), putCrossSellConfig: vi.fn() };
vi.mock("../hooks/useApi.js", () => ({ useApi: () => api }));
it("ZQA30 keeps 3 across delayed save, repeated click and a divergent response of 5", async () => {
  const initial = { enabled: true, strategies: ["same_category"], limits: { maxSuggestionsPerSession: 3, cooldownSeconds: 120 } };
  api.getCrossSellConfig.mockResolvedValue(initial);
  let resolve!: (value: unknown) => void;
  api.putCrossSellConfig.mockImplementationOnce(() => new Promise(done => { resolve = done; }))
    .mockResolvedValueOnce({ ...initial, limits: { ...initial.limits, maxSuggestionsPerSession: 5 } });
  let vm!: ReturnType<typeof useCrossSellPage>;
  function Probe() { vm = useCrossSellPage("store"); return null; }
  const view = ui();
  try {
    await view.render(<Probe />);
    await act(() => vm.patchConfig({ enabled: false }));
    await act(() => { void vm.save(); void vm.save(); vm.patchConfig({ enabled: true }); });
    expect(api.putCrossSellConfig).toHaveBeenCalledTimes(1);
    expect(vm.state.config.enabled).toBe(false);
    await act(async () => { resolve({ ...initial, enabled: false }); });
    await act(() => vm.patchConfig({ enabled: true }));
    await act(() => vm.save());
    expect(vm.state.config.limits.maxSuggestionsPerSession).toBe(3);
    expect(api.getCrossSellConfig).toHaveBeenCalledTimes(2);
    expect(api.putCrossSellConfig.mock.calls.map(([body]) => [body.enabled, body.limits.maxSuggestionsPerSession]))
      .toEqual([[false, 3], [true, 3]]);
    await act(() => vm.patchConfig({ enabled: false }));
    api.putCrossSellConfig.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({ ...initial, enabled: false });
    await act(async () => vm.save());
    expect(vm.saveError).toBeTruthy();
    expect(vm.state.config.enabled).toBe(false);
    await act(async () => vm.save());
    expect(vm.saveError).toBeFalsy();
    api.getCrossSellConfig.mockResolvedValue({ ...initial, enabled: false });
    await act(async () => vm.reload());
    expect(vm.state.config).toMatchObject({ enabled: false, limits: { maxSuggestionsPerSession: 3 } });
  } finally { await view.close(); }
});
