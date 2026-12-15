// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { test, vi, expect } from "vitest";
import { KnowledgeTest } from "./KnowledgeTest.js";
const api = vi.hoisted(() => ({ testKnowledge: vi.fn() }));
vi.mock("../../hooks/useApi.js", () => ({ useApi: () => api }));
for (const mode of ["answered", "insufficient", "exhausted", "duplicate"])
  test("RAG-01 RAG-02 RAG-03 RAG-04 RAG-05 " + mode, async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const el = document.createElement("div");
    document.body.appendChild(el);
    const root = createRoot(el);
    const quota = {
      remaining: mode === "exhausted" ? 0 : 20,
      limit: 20,
      renewsAt: "2027-01-01T03:00:00Z",
    };
    api.testKnowledge
      .mockReset()
      .mockResolvedValue({
        status: mode,
        answer: mode === "answered" ? "Trocas em loja" : null,
        sources: [{ type: "policy", id: "returns" }],
        quota: { ...quota, remaining: 19 },
      });
    try {
      await act(async () =>
        root.render(
          <KnowledgeTest
            status={{
              total: 2,
              products: 1,
              policies: 1,
              faq: 0,
              config: 0,
              failed: 2,
              pending: 1,
              quota,
            }}
          />
        )
      );
      expect(el.textContent).toContain("2 falhas");
      if (!quota.remaining) {
        expect(el.textContent).toContain("esgotada");
        expect(el.querySelector("button")?.disabled).toBe(true);
        expect(api.testKnowledge).not.toHaveBeenCalled();
        return;
      }
      const field = el.querySelector("textarea")!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(
          HTMLTextAreaElement.prototype,
          "value"
        )!.set!.call(field, "Teste");
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => el.querySelector("button")!.click());
      expect(api.testKnowledge).toHaveBeenCalledTimes(1);
      expect(el.textContent).toContain("19 de 20");
      expect(el.textContent).toContain(
        mode === "answered"
          ? "Política · returns"
          : mode === "duplicate"
          ? "já registrada"
          : "evidência suficiente"
      );
    } finally {
      act(() => root.unmount());
      el.remove();
      vi.unstubAllGlobals();
    }
  });
