// @vitest-environment jsdom
import React, { act } from "react";
import { expect, it, vi } from "vitest";
import { CategoriesPage } from "./CategoriesPage.js";
import { ui } from "../meta-ads-agent/test-helpers.js";

const api = {
  listCategories: vi.fn().mockResolvedValue([
    { id: "p", name: "Pai", product_count: 2, deletion_impact: "current", is_active: true },
    { id: "child", name: "Filho", product_count: 0, parent_id: "p" },
    { id: "nested", name: "Neto", product_count: 0, parent_id: "child" },
    { id: "other", name: "Destino", product_count: 0 },
  ]),
  deleteCategory: vi.fn().mockResolvedValue({ deleted: true }),
};
vi.mock("../../hooks/useApi.js", () => ({ useApi: () => api }));

it("requires a valid destination and explicit confirmation for populated categories", async () => {
  const view = ui();
  const click = async (label: string) => act(async () => {
    const button = Array.from(document.querySelectorAll("button")).find(el =>
      el.getAttribute("aria-label") === label || el.textContent?.trim() === label);
    expect(button, label).toBeDefined();
    button!.click();
  });
  try {
    await view.render(<CategoriesPage apiBaseUrl="" me={{ id: "shop" } as never} />);
    for (const cancel of [true, false]) {
      await click("Ações de Pai");
      await click("Excluir categoria");
      expect(document.body.textContent).toContain("Produtos vinculados: 2. Subcategorias diretas: 1.");
      const select = document.querySelector<HTMLSelectElement>('[role="dialog"] select')!;
      expect(Array.from(select.options).map(o => o.value)).toEqual(["", "other"]);
      await click("Transferir e excluir");
      expect(api.deleteCategory).not.toHaveBeenCalled();
      await act(async () => {
        select.value = "other";
        select.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await click(cancel ? "Cancelar" : "Transferir e excluir");
      if (cancel) expect(api.deleteCategory).not.toHaveBeenCalled();
    }
    expect(api.deleteCategory).toHaveBeenCalledExactlyOnceWith("shop", "p", { destination_id: "other", impact: "current" });
  } finally {
    await view.close();
  }
});
