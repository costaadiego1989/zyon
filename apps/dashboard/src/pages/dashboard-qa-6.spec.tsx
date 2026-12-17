// @vitest-environment jsdom
import { act } from "react";
import { vi } from "vitest";
import { ui } from "./meta-ads-agent/test-helpers.js";
import { useExperimentsPage } from "./experiments/hooks/useExperimentsPage.js";
import { DashboardHttpError } from "../api-client.js";
import { useCouponsPage } from "./coupons/useCouponsPage.js";
const api = {
  listCoupons: vi.fn(), createCoupon: vi.fn(), editCoupon: vi.fn(),
  getExperiments: vi.fn(), updateExperiment: vi.fn(), createExperiment: vi.fn(),
};
vi.mock("../hooks/useApi.js", () => ({ useApi: () => api }));
import { experimentWeights } from "./experiments/weights.js";
import { experimentValues } from "./experiments/hooks/useExperimentForm.js";
import { it, expect } from "vitest";
import { couponFormValues, copyCoupon } from "./coupons/useCouponsPage.js";
const original = { id: "1", createdAt: "", code: "ABC", discountType: "fixed" as const, discountValue: 12,
  usedCount: 4, isActive: true, expiresAt: "2027-01-02T02:59:59.999Z", maxUses: 8, minCartValue: 100 };
it("ZQA16 reopens saved coupon terms on the correct day", () => {
  expect(couponFormValues(original)).toMatchObject({ code: "ABC", discountValue: "12", minCartValue: "100", maxUses: "8", expiresAt: "2027-01-01" });
});

it("ZQA18 archived copy needs a new code and carries no historic uses", () => {
  const copy = copyCoupon(original);
  expect(copy.code).toBe("");
  expect(copy).not.toHaveProperty("usedCount");
  expect(copy.maxUses).toBe("8");
  expect(original.usedCount).toBe(4);
});

const experiment = { id: "e", name: "A/B", description: "Objetivo", status: "draft" as const, sample_size: 100,
  created_at: "", control_variant_id: "a", variants: [{ id: "a", name: "A", system_prompt: "Olá", weight: 60, is_control: true }] };
it("ZQA20 reopens the actual instructions and control weights", () => {
  expect(experimentValues(experiment).variants[0]).toEqual({ name: "A", description: "Olá", weight: 60, is_control: true });
});

it.each(["running", "paused", "completed"] as const)("ZQA21 %s copy omits identities and results", status => {
  const copy = experimentValues({ ...experiment, status, winner_variant_id: "a", metrics: [] });
  expect(copy).not.toHaveProperty("winner_variant_id");
  expect(copy).not.toHaveProperty("metrics");
  expect(copy.variants[0]).not.toHaveProperty("id");
  expect(experiment.variants[0].id).toBe("a");
});

it("ZQA20 shows the saved split and reallocates when adding an approach", () => {
  const variants = [{ weight: 60 }, { weight: 40 }];
  expect(experimentWeights(variants)).toEqual([60, 40]);
  expect(experimentWeights([...variants, {}])).toEqual([34, 33, 33]);
});

it("ZQA16 ZQA18 preserves redemptions and copies only restrictions into a new draft", async () => {
  const used = { ...original, updatedAt: "2026-01-01T00:00:00Z", allowedSkus: ["SKU"], expiresAt: undefined };
  api.listCoupons.mockResolvedValue([used]);
  const view = ui();
  let vm!: ReturnType<typeof useCouponsPage>;
  function Probe() { vm = useCouponsPage(); return null; }
  try {
    await view.render(<Probe />);
    await act(() => vm.openEditor(vm.coupons[0]));
    expect(vm.locked).toBe(true);
    await act(() => vm.patch({ maxUses: "9", expiresAt: "2000-01-01" }));
    await act(async () => vm.handleCreate());
    expect(api.editCoupon).not.toHaveBeenCalled();
    expect(vm.fieldErrors.expiresAt).toBeTruthy();
    api.editCoupon.mockRejectedValueOnce(new DashboardHttpError(409, "coupon_changed"));
    await act(() => vm.patch({ expiresAt: "" }));
    await act(async () => vm.handleCreate());
    expect(vm.formError).toContain("O cupom mudou");
    expect(api.listCoupons).toHaveBeenCalledTimes(2);
    await act(() => vm.openEditor(vm.coupons[0]));
    await act(() => vm.patch({ maxUses: "9" }));
    await act(async () => vm.handleCreate());
    expect(api.editCoupon).toHaveBeenCalledWith("1", expect.objectContaining({ max_usages: 9, updated_at: used.updatedAt, code: "ABC" }));
    await act(async () => vm.loadArchived());
    expect(api.listCoupons).toHaveBeenLastCalledWith(true);
    await act(() => vm.duplicate(vm.archived[0]));
    expect(vm.locked).toBe(false);
    await act(() => vm.patch({ code: "NOVO" }));
    await act(async () => vm.handleCreate(false));
    const [body] = api.createCoupon.mock.calls[0];
    expect(body).toMatchObject({ code: "NOVO", is_active: false, restrictions: { allowed_skus: ["SKU"] } });
    for (const key of ["id", "usedCount", "used_count", "updated_at"]) expect(body).not.toHaveProperty(key);
    expect(used.usedCount).toBe(4);
  } finally { await view.close(); }
});

it.each(["draft", "running"] as const)("ZQA20 ZQA21 saves %s via the correct operation", async status => {
  const source = { ...experiment, status, metrics: [{ conversions: 11 }], variants: [
    ...experiment.variants, { id: "b", name: "B", system_prompt: "Oi", weight: 40, is_control: false },
  ] };
  api.getExperiments.mockResolvedValue([source]);
  api.updateExperiment.mockReset().mockResolvedValue({ ...source, name: "Novo" });
  api.createExperiment.mockReset().mockResolvedValue({ ...source, id: "copy", name: "Novo", status: "draft", metrics: [] });
  const view = ui();
  const me = { id: "shop" } as never;
  let vm!: ReturnType<typeof useExperimentsPage>;
  function Probe() { vm = useExperimentsPage({ me }); return null; }
  try {
    await view.render(<Probe />);
    await act(() => status === "draft" ? vm.editDraft() : vm.duplicate());
    await act(() => vm.patch({ name: "Novo" }));
    await act(async () => vm.handleCreateExperiment());
    const expected = { name: "Novo", description: "Objetivo", sample_size: 100, variants: [
      { name: "A", description: "Olá", weight: 60, is_control: true },
      { name: "B", description: "Oi", weight: 40, is_control: false },
    ] };
    if (status === "draft") {
      expect(api.updateExperiment).toHaveBeenCalledWith("e", expected);
      expect(api.createExperiment).not.toHaveBeenCalled();
    } else {
      expect(api.createExperiment).toHaveBeenCalledWith(expected);
      expect(api.updateExperiment).not.toHaveBeenCalled();
      expect(source.metrics).toEqual([{ conversions: 11 }]);
    }
    expect(vm.experiments).toContainEqual(expect.objectContaining({ status: "draft", name: "Novo" }));
  } finally { await view.close(); }
});
