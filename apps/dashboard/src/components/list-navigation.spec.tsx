// @vitest-environment jsdom
import React, { act } from "react";
import { expect, it, vi } from "vitest";
import { ui } from "../pages/meta-ads-agent/test-helpers.js";
import { DataPanel } from "./DataPanel.js";
import { TabBar } from "./TabBar.js";

it("forwards page size and exposes keyboard navigation with associated panels", async () => {
  const screen = ui();
  const resize = vi.fn();
  const activate = vi.fn();
  try {
    await screen.render(<DataPanel title="Lista" pageSize={10} page={1} total={52} onPageChange={vi.fn()} onPageSizeChange={resize}>
      <TabBar tabs={["one","two"].map(key => ({ key, label: key, panelId: key, icon: null }))}
        activeTab="one" onTabChange={activate} />
    </DataPanel>);
    const select = screen.container.querySelector("select")!;
    await act(async () => { select.value = "20"; select.dispatchEvent(new Event("change", {bubbles:true})); });
    expect(resize).toHaveBeenCalledWith(20);
    const first = screen.container.querySelector('[aria-selected="true"]')!;
    await act(async () => { first.dispatchEvent(new KeyboardEvent("keydown", {key:"ArrowRight", bubbles:true})); });
    expect(activate).toHaveBeenCalledWith("two");
    expect(document.activeElement?.getAttribute("aria-controls")).toBe("two");
  } finally { await screen.close(); }
});
