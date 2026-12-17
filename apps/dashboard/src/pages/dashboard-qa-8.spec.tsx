// @vitest-environment jsdom
import { act } from "react";
import { expect, it, vi } from "vitest";
import { KnowledgePage } from "./knowledge/KnowledgePage.js";
import { ui } from "./meta-ads-agent/test-helpers.js";
const api = { getKnowledgePolicies: async () => null, getKnowledgeStatus: async () => null };
vi.mock("../hooks/useApi.js", () => ({ useApi: () => api }));
it("ZQA31 keeps policy counter current on typing, paste and delete without blur", async () => {
  const view = ui();
  try {
    await view.render(<KnowledgePage apiBaseUrl="" me={{ id: "m" } as never} />);
    const area = view.container.querySelector<HTMLTextAreaElement>("#policy-returns")!;
    for (const value of ["A", "ABCDEF", ""]) {
      await act(() => {
        area.value = value;
        area.dispatchEvent(new Event("input", { bubbles: true }));
      });
      expect(view.container.querySelector("#policy-count-returns")?.textContent).toContain(value.length + " / 5.000");
    }
  } finally { await view.close(); }
});
