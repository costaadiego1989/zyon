// @vitest-environment jsdom
import { act, createElement } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { ApiContext, type DashboardApi } from "../../hooks/useApi.js";
import { ui } from "../meta-ads-agent/test-helpers.js";
import { useJourneyFunnelPage } from "./useFunnelPage.js";

let screen: ReturnType<typeof ui>;
let vm: ReturnType<typeof useJourneyFunnelPage>;
afterEach(async () => { await screen.close(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const step = (count: number) => ({ name: "entry", label: "Entrada", count, percentage: 100 });
const metrics = (count: number) => ({
  totalJourneys: count, steps: [step(count)], transitions: [], conversionPercent: null, paidOrders: 0,
  bottleneck: null, convertedJourneys: 0, partial: false, windowHours: 168,
});
const segment = (count: number) => ({
  ...metrics(count), period: { from: "2026-12-01", to: "2026-12-02" }, checkout: {
    ...metrics(1), steps: [{...step(1), name: "checkout_started", label: "Checkout iniciado"}],
  }, abandonment: { inferredExits: count - 1, recoverableCarts: 0 },
});
const report = (count: number) => ({
  ...segment(count), previous: { ...segment(count + 1), breakdowns: {} },
  breakdowns: { mobile: segment(count) }, filters: {channel: "all"}, origins: [],
});
const live = (id: string) => ({sessions: [{journeyId: id}], page: 1, pageSize: 10});
function fixture() {
  screen = ui();
  const api = {
    getSalesJourneyFunnel: vi.fn().mockResolvedValue(report(9)),
    listActiveJourneys: vi.fn().mockResolvedValue(live("old")),
  };
  function View({ merchantId, media }: { merchantId: string; media: boolean }) {
    vm = useJourneyFunnelPage({ merchantId, media });
    return createElement("div", null, vm.loading ? "Carregando" : vm.metrics?.totalJourneys);
  }
  const show = (merchantId = "loja", media = true) =>
    screen.render(createElement(ApiContext.Provider, { value: api as unknown as DashboardApi },
      createElement(View, { merchantId, media })));
  return { api, show };
}

function csvDownload() {
  const save = vi.fn();
  vi.stubGlobal("URL", { createObjectURL: save, revokeObjectURL: vi.fn() });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  return { save, read: () => new Promise<string>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.readAsText(save.mock.calls[0][0]);
  }) };
}

test("Zyon_SAFE_07", async () => {
  const { api, show } = fixture();
  await show();
  const csv = csvDownload();
  let old!: (value: unknown) => void, oldLive!: (value: unknown) => void;
  api.getSalesJourneyFunnel.mockImplementationOnce(() => new Promise(resolve => { old = resolve; }));
  api.listActiveJourneys.mockImplementationOnce(() => new Promise(resolve => { oldLive = resolve; }));
  await act(async () => vm.setOrigin({ channel: "whatsapp", campaignId: "camp", adId: "101" }));
  expect(screen.container.textContent).toBe("Carregando");
  expect(vm.report).toBeNull();
  expect(vm.activity).toBeNull();
  vm.exportCsv();
  expect(csv.save).not.toHaveBeenCalled();
  api.getSalesJourneyFunnel.mockResolvedValue(report(3));
  api.listActiveJourneys.mockResolvedValue(live("B"));
  await act(async () => {
    vm.setOrigin({ channel: "whatsapp", campaignId: "camp", adId: "202" });
    vm.setCompareEnabled(true);
    vm.setBreakdown("device");
  });
  expect(api.getSalesJourneyFunnel.mock.calls[1][2].aborted).toBe(true);
  expect(api.listActiveJourneys.mock.calls[1][2].aborted).toBe(true);
  await act(async () => { old(report(99)); oldLive(live("A")); });
  expect(screen.container.textContent).toBe("3");
  expect(vm.report?.abandonment.inferredExits).toBe(2);
  expect(vm.previous?.totalJourneys).toBe(4);
  expect(vm.groups.mobile.totalJourneys).toBe(3);
  expect(vm.activity?.sessions[0].journeyId).toBe("B");
  vm.exportCsv();
  const text = await csv.read();
  expect(text).toContain('"Entrada","3"');
  expect(text).toContain('"202"');
  expect(text).not.toMatch(/"99"|"101"/);
});

test("checkout and active sessions keep the same acquisition but independent dates and pages", async () => {
  const { api, show } = fixture();
  await show();
  const origin = {channel: "storefront" as const, campaignId: "camp", adId: "123"};
  const range = {from:"2026-12-01", to:"2026-12-02"};
  await act(async () => { vm.setOrigin(origin); vm.setDateRange(range); vm.setBreakdown("device"); vm.setCompareEnabled(true); });
  await act(async () => vm.setActivePage(2));
  await act(async () => vm.setCheckout(true));
  expect(vm.metrics?.totalJourneys).toBe(1);
  expect(vm.previous?.totalJourneys).toBe(1);
  expect(vm.groups.mobile.totalJourneys).toBe(1);
  expect(api.getSalesJourneyFunnel.mock.calls.at(-1)?.[1]).toEqual({...origin,...range,period:"7d",breakdown:"device",compare:true});
  expect(api.listActiveJourneys.mock.calls.at(-1)?.[1]).toEqual({...origin, page: 2, pageSize: 10});
  const csv = csvDownload();
  vm.exportCsv();
  expect(await csv.read()).toContain('"Checkout iniciado","1"');
  await act(async () => vm.setDateRange({from:"2026-12-04",to:""}));
  expect(vm.error).toMatch(/data final/);
  expect(vm.metrics).toBeNull();
  expect(api.getSalesJourneyFunnel).toHaveBeenCalledTimes(2);
  expect(api.listActiveJourneys).toHaveBeenCalledTimes(3);
});

test("errors clear data and retry respects changed media access and store", async () => {
  const { api, show } = fixture();
  await show();
  await act(async () => vm.setOrigin({channel:"all",campaignId:"camp",adId:"123"}));
  api.getSalesJourneyFunnel.mockRejectedValueOnce(Error("offline"));
  api.listActiveJourneys.mockRejectedValueOnce(Error("offline"));
  await show("loja", false);
  expect(vm.error).toMatch(/funil/);
  expect(vm.activityError).toMatch(/sessões/);
  expect(vm.report).toBeNull();
  expect(vm.activity).toBeNull();
  expect(vm.origin.campaignId).toBeUndefined();
  await act(async () => vm.refresh());
  expect(vm.metrics?.totalJourneys).toBe(9);
  expect(vm.origins).toBeUndefined();
  await show("outra");
  expect(api.getSalesJourneyFunnel.mock.calls.at(-1)?.[1]).not.toHaveProperty("campaignId");
  expect(api.listActiveJourneys.mock.calls.at(-1)?.[1]).toEqual({channel:"all",page:1,pageSize:10});
});
