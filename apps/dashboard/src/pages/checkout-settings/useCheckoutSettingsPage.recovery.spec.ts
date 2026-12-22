/** @vitest-environment jsdom */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { it, expect, afterEach, vi } from "vitest";
import { ApiContext, type DashboardApi } from "../../hooks/useApi.js";
import { DashboardHttpError } from "../../api-client.js";
import { useCheckoutSettingsPage, type CheckoutSettingsViewModel } from "./useCheckoutSettingsPage.js";
import type { CheckoutEditorSettings } from "../../api/endpoints/checkout-settings.js";

vi.mock("../../hooks/useErrorReporter.js", () => ({ useErrorReporter: () => ({ reportError: vi.fn() }) }));
vi.mock("../../components/Toast.js", () => ({ showToast: vi.fn() }));

let root: Root;
let vm: CheckoutSettingsViewModel;
const me = { id: "shop", name: "Test", user_id: "editor" };
const fixed = { mode: "fixed", text: "Quer ajuda?" } as const;
const ai = { mode: "ai", tone: "premium" } as const;
const settings: CheckoutEditorSettings = {
  merchantId: "shop", etag: '"one"', mode: "silent_until_trigger", triggerRules: [],
  widgetBehavior: { position: "bottom_right", startMinimized: false, openWidgetOnTrigger: true, initialDelaySeconds: 0, presentationMode: "fab" },
  suppressionRules: { suppressAfterOfferAccepted: false, respectBuyerOptOut: true, suppressedSteps: [], blockedRegions: [] },
  interventionPolicy: { minimumAbandonmentScore: 0.7, cooldownSeconds: 120, maxInterventionsPerSession: 3, idleSeconds: 180 },
  handoff: { enabled: false, message: "", channels: [] }, advancedRules: [], createdAt: "", updatedAt: "",
  idle: { storefront: { mode: "legacy", revision: 0 }, whatsapp: { ...ai, revision: 3 }, agent: { tone: "friendly" } },
};
const next = { ...settings, etag: '"two"', idle: { ...settings.idle!, storefront: { ...fixed, revision: 1 } } };

function Panel() {
  vm = useCheckoutSettingsPage({ me });
  return createElement("button", { disabled: vm.busy || !vm.settings || vm.reloadRequired, onClick: vm.save },
    vm.loading ? "Carregando" : "Salvar");
}
async function mount() {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  root = createRoot(document.body.appendChild(document.createElement("div")));
  const api = { getCheckoutSettings: vi.fn(async () => settings), patchCheckoutSettings: vi.fn(async () => next) };
  const show = async () => act(async () => root.render(createElement(ApiContext.Provider,
    { value: api as unknown as DashboardApi }, createElement(Panel))));
  return { api, show };
}
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
});

it("Zyon_MSG_04", async () => {
  const { api, show } = await mount();
  let resolve!: (s: CheckoutEditorSettings) => void;
  api.getCheckoutSettings.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  await show();
  const button = document.querySelector("button")!;
  expect(button.disabled).toBe(true);
  expect(button.textContent).toBe("Carregando");
  expect(vm.draft).toBeNull();
  await act(async () => { button.click(); vm.save(); });
  expect(api.patchCheckoutSettings).not.toHaveBeenCalled();
  await act(async () => resolve(settings));
  expect(vm.draft?.idle.whatsapp).toEqual(ai);
  expect(vm.loading).toBe(false);
});

it("salva só o canal alterado com a revisão de edição e preserva o outro na recarga", async () => {
  const { api, show } = await mount();
  await show();
  act(() => vm.patchDraft({ idle: { storefront: fixed, whatsapp: ai } }));
  await act(async () => vm.save());
  expect(api.patchCheckoutSettings.mock.calls).toEqual([[{ idlePolicy: { channel: "storefront", ...fixed, expectedRevision: 0 } }, '"one"']]);
  api.getCheckoutSettings.mockResolvedValueOnce(next);
  await act(async () => vm.load());
  expect(vm.draft?.idle).toEqual({ storefront: fixed, whatsapp: ai });
  expect(vm.settings?.idle?.storefront.revision).toBe(1);
  expect(vm.settings?.idle?.whatsapp.revision).toBe(3);
  expect(vm.dirty).toBe(false);
});

it("uma leitura antiga não substitui a leitura e a edição mais recentes", async () => {
  const { api, show } = await mount();
  let release!: (value: CheckoutEditorSettings) => void;
  api.getCheckoutSettings.mockReturnValueOnce(new Promise(resolve => { release = resolve; })).mockResolvedValueOnce(next);
  await show();
  await act(async () => vm.load());
  act(() => vm.patchDraft({ idle: { storefront: ai, whatsapp: fixed } }));
  await act(async () => release(settings));
  expect(vm.draft?.idle).toEqual({ storefront: ai, whatsapp: fixed });
  expect(vm.settings?.etag).toBe('"two"');
  expect(vm.dirty).toBe(true);
});

it("conflito e leitura indisponível mantêm o rascunho até revisão explícita", async () => {
  const { api, show } = await mount();
  await show();
  act(() => vm.patchDraft({ idle: { storefront: ai, whatsapp: ai }, idleSeconds: 240 }));
  api.patchCheckoutSettings.mockRejectedValueOnce(new DashboardHttpError(412, ""));
  await act(async () => vm.save());
  expect(vm.reloadRequired).toBe(true);
  api.getCheckoutSettings.mockRejectedValueOnce(new DashboardHttpError(503, ""));
  await act(async () => vm.load());
  expect(vm.message?.kind).toBe("error");
  await act(async () => vm.save());
  expect(api.patchCheckoutSettings).toHaveBeenCalledTimes(1);
  api.getCheckoutSettings.mockResolvedValueOnce({ ...next, idle: { ...next.idle, whatsapp: { ...fixed, revision: 4 } } });
  await act(async () => vm.load());
  expect(vm.draft?.idle).toEqual({ storefront: ai, whatsapp: fixed });
  expect(vm.draft?.idleSeconds).toBe(240);
  expect(vm.reloadRequired).toBe(false);
  expect(vm.settings?.etag).toBe('"two"');
  expect(api.patchCheckoutSettings).toHaveBeenCalledTimes(1);
});

it("duas mudanças usam ETags sucessivos e uma falha parcial permite repetir só o canal pendente", async () => {
  const { api, show } = await mount();
  await show();
  act(() => vm.patchDraft({ idle: { storefront: fixed, whatsapp: fixed } }));
  api.patchCheckoutSettings.mockResolvedValueOnce(next).mockRejectedValueOnce(new DashboardHttpError(503, ""));
  await act(async () => vm.save());
  const pending = { idlePolicy: { channel: "whatsapp", ...fixed, expectedRevision: 3 } };
  expect(api.patchCheckoutSettings.mock.calls).toEqual([
    [{ idlePolicy: { channel: "storefront", ...fixed, expectedRevision: 0 } }, '"one"'], [pending, '"two"'],
  ]);
  expect(vm.dirty).toBe(true);
  expect(vm.draft?.idle.whatsapp).toEqual(fixed);
  expect(vm.message?.text).toContain("WhatsApp");
  api.patchCheckoutSettings.mockResolvedValueOnce({ ...next, etag: '"three"', idle: { ...next.idle, whatsapp: { ...fixed, revision: 4 } } });
  await act(async () => vm.save());
  expect(api.patchCheckoutSettings.mock.calls.slice(2)).toEqual([[pending, '"two"']]);
  expect(vm.dirty).toBe(false);
});

it("a resposta de gravação não apaga uma edição posterior", async () => {
  const { api, show } = await mount();
  await show();
  act(() => vm.patchDraft({ idle: { storefront: fixed, whatsapp: ai } }));
  let release!: (value: typeof next) => void;
  api.patchCheckoutSettings.mockReturnValueOnce(new Promise(resolve => { release = resolve; }));
  await act(async () => { vm.save(); });
  act(() => vm.patchDraft({ idle: { storefront: ai, whatsapp: ai } }));
  await act(async () => release(next));
  expect(vm.draft?.idle.storefront).toEqual(ai);
  expect(vm.settings?.idle?.storefront).toEqual({ ...fixed, revision: 1 });
  expect(vm.dirty).toBe(true);
});
