// @vitest-environment jsdom
import { act } from "react";
import { expect, it } from "vitest";
import { ui } from "./meta-ads-agent/test-helpers.js";
import { ToastContainer, showToast } from "../components/Toast.js";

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
