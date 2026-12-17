// @vitest-environment jsdom
import { act } from "react";
import { expect, it, vi } from "vitest";
import { ui } from "./meta-ads-agent/test-helpers.js";
import { ToastContainer, showToast } from "../components/Toast.js";

import { useAgentConfigPage } from "./useAgentConfigPage.js";
import { useIntentMemoryPage } from "./intent-memory/useIntentMemoryPage.js";
import { usePostSaleConfig } from "./post-sale/usePostSaleConfig.js";

const api = {
  getMerchantRules: async () => ({}), getAgentRules: async () => ({}), getCheckoutSettings: async () => ({}),
  getIntentMemoryRecords: async () => [], getStoreSettings: async () => ({}),
  putStoreSettings: vi.fn(), putAgentRules: vi.fn(),
};
vi.mock("../hooks/useApi.js", () => ({ useApi: () => api }));
vi.mock("../hooks/useErrorReporter.js", () => ({ reportError: vi.fn() }));

async function checkNotice(key: string) {
  const view = ui();
  try {
    await view.render(<ToastContainer />);
    await act(() => {
      showToast("success", "Salvo", key);
      showToast("success", "Salvo", key);
      showToast("error", "Falha independente");
    });
    expect(view.container.querySelectorAll('[role="status"]')).toHaveLength(1);
    expect(view.container.querySelectorAll('[role="alert"]')).toHaveLength(1);
  } finally { await view.close(); }
}
it("ZQA32 agent settings replace their previous confirmation", () => checkNotice("agent-settings"));
it("ZQA33 intent-memory replaces its previous confirmation", () => checkNotice("intent-memory"));
it("ZQA34 post-sale-config replaces its previous confirmation", () => checkNotice("post-sale-config"));

it.each(["ZQA32", "ZQA33", "ZQA34"])("%s confirms a real save once and never confirms rejection", async criterion => {
  const me = { id: "shop" } as never;
  const view = ui();
  const write = criterion === "ZQA32" ? api.putAgentRules : api.putStoreSettings;
  write.mockReset().mockRejectedValueOnce(new Error("offline")).mockResolvedValue({});
  let submit!: () => void;
  let agent!: ReturnType<typeof useAgentConfigPage>;
  function Probe() {
    agent = useAgentConfigPage({ me });
    const memory = useIntentMemoryPage({ me });
    const postSale = usePostSaleConfig({ me });
    submit = criterion === "ZQA32" ? agent.handleSave : criterion === "ZQA33"
      ? () => memory.handleToggleTracking(false) : () => postSale.update("reviewEnabled", false);
    return <ToastContainer />;
  }
  try {
    await view.render(<Probe />);
    await act(() => agent.patch({ agentName: "Atendente" }));
    await act(async () => { submit(); submit(); });
    expect(write).toHaveBeenCalledTimes(1);
    expect(view.container.querySelectorAll('[role="status"]')).toHaveLength(0);
    await act(async () => { submit(); submit(); });
    expect(write).toHaveBeenCalledTimes(2);
    expect(view.container.querySelectorAll('[role="status"]')).toHaveLength(1);
  } finally { await view.close(); }
});
