// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { CategoryForm } from "./categories/components/CategoryForm.js";
vi.mock("../hooks/useApi.js", () => ({ useApi: () => ({}) }));
it("ZQA04 shows conflict on slug and keeps the category name", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const props = { mode: "create" as const, category: null, parentOptions: [], saving: false, onSave: vi.fn(), onCancel: vi.fn() };
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  const change = (input: HTMLInputElement, value: string) => act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  try {
    await act(() => root.render(<CategoryForm {...props} />));
    const [name, slug] = Array.from(document.querySelectorAll<HTMLInputElement>("form input"));
    await change(name, "Nova");
    await act(() => document.querySelector("form")!.requestSubmit());
    await act(() => root.render(<CategoryForm {...props} saveError="category_slug_already_exists" />));
    expect(document.body.textContent).toContain("identificador já está em uso");
    await change(slug, "nova-2");
    expect(document.body.textContent).not.toContain("identificador já está em uso");
    expect(name.value).toBe("Nova");
  } finally { await act(() => root.unmount()); vi.unstubAllGlobals(); }
});
