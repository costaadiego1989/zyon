import { CouponForm } from "./coupons/CouponForm.js";
// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { CategoryForm } from "./categories/components/CategoryForm.js";
vi.mock("../hooks/useApi.js", () => ({ useApi: () => ({}) }));
it("ZQA12 category actions send the chosen status", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const save = vi.fn();
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  try {
    await act(() => root.render(<CategoryForm mode="create" category={null} parentOptions={[]} saving={false} onSave={save} onCancel={vi.fn()} />));
    const name = document.querySelector<HTMLInputElement>("form input")!;
    await act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(name, "Nova");
      name.dispatchEvent(new Event("input", { bubbles: true }));
    });
    for (const label of ["Salvar como rascunho", "Salvar e publicar"]) {
      await act(() => Array.from(document.querySelectorAll("button")).find(el => el.textContent === label)!.click());
    }
    expect(save.mock.calls.map(([data]) => data.is_active)).toEqual([false, true]);
  } finally { await act(() => root.unmount()); vi.unstubAllGlobals(); }
});

it("ZQA14 coupon submission distinguishes draft from publish", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const handleCreate = vi.fn();
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  try {
    const vm = { allowDraft: true, showForm: true, handleCreate, fieldErrors: {}, form: { discountType: "percent" } };
    await act(() => root.render(<CouponForm vm={vm as never} />));
    for (const label of ["Salvar como rascunho", "Salvar e publicar"]) {
      await act(() => Array.from(document.querySelectorAll("button")).find(el => el.textContent === label)!.click());
    }
    expect(handleCreate.mock.calls).toEqual([[false], [true]]);
  } finally { await act(() => root.unmount()); vi.unstubAllGlobals(); }
});
