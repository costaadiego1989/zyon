import React from "react";
import { it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { WhatsAppTemplatesTab } from "./WhatsAppTemplatesTab.js";
let status = "submitted";
vi.mock("../post-sale/usePostSaleTemplates.js", () => ({
  usePostSaleTemplates: () => ({
    templates: {},
    get: () => ({ metaStatus: status }),
  }),
}));
it("WPP-04 actions reflect approval state and do not resubmit pending models", () => {
  for (const [state, label, action] of [
    ["approved", "Aprovado pela Meta", "Ver e editar"],
    ["rejected", "Não aprovado pela Meta", "Revisar texto"],
    ["submitted", "Em análise pela Meta", "Atualizar estado"],
  ]) {
    status = state;
    const html = renderToStaticMarkup(<WhatsAppTemplatesTab me={null} />);
    expect(html).toContain(label);
    expect(html).toContain(action);
    if (state === "submitted") expect(html).not.toContain("Ver e editar");
  }
});
