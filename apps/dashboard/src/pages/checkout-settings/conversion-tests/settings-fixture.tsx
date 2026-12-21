import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, vi } from "vitest";
import type { CheckoutSettings, CheckoutSettingsPatch } from "@zyon/shared-types";
import { createDashboardApi, type MerchantProfile } from "../../../api-client.js";
import { ApiContext } from "../../../hooks/useApi.js";
import { DEFAULT_DRAFT, draftToPatch } from "../lib/draft.js";
import { useCheckoutSettingsPage, type CheckoutSettingsViewModel } from "../useCheckoutSettingsPage.js";

const roots: ReturnType<typeof createRoot>[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await act(() => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});
export async function mount(children: React.ReactNode) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  roots.push(root);
  await act(async () => root.render(children));
}
export const me = { id: "shop" } as MerchantProfile;

export async function settingsFixture(page?: React.ReactNode) {
  let current = {
    ...draftToPatch(DEFAULT_DRAFT),
    merchantId: "shop",
    updatedAt: "2026-12-01T00:00:00.000Z",
  } as CheckoutSettings;
  let revision = 1,
    failure = false;
  const previews:unknown[]=[];
  const writes: CheckoutSettingsPatch[] = [];
  const api = createDashboardApi({
    baseUrl: "https://api.example.test",
    fetchImpl: async (_url, init) => {
      if(init?.method==="POST"&&String(_url).endsWith("/checkout-settings/conversion-preview")){
        previews.push(JSON.parse(String(init.body)));
        return Response.json({products:[],items:[],totalCents:0});
      }
      if (init?.method === "PUT") {
        if (failure) return new Response("{}", { status: 500 });
        if (new Headers(init.headers).get("If-Match") !== '"v' + revision + '"')
          return new Response("{}", { status: 412 });
        const patch = JSON.parse(String(init.body));
        writes.push(patch);
        revision++;
        current = {
          ...current,
          ...patch,
          conversion: { ...current.conversion, ...patch.conversion },
          updatedAt: new Date(revision).toISOString(),
        };
      }
      return new Response(JSON.stringify(current), {
        headers: { etag: '"v' + revision + '"', "content-type": "application/json" },
      });
    },
  });
  let vm!: CheckoutSettingsViewModel;
  function Hook() {
    vm = useCheckoutSettingsPage({ me });
    return null;
  }
  await mount(<ApiContext.Provider value={api}>{page ?? <Hook />}</ApiContext.Provider>);
  return {
    previews,
    writes,
    get vm() {
      return vm;
    },
    fail(value: boolean) {
      failure = value;
    },
    conflict() {
      revision++;
      current = { ...current, updatedAt: new Date(revision).toISOString() };
    },
  };
}
