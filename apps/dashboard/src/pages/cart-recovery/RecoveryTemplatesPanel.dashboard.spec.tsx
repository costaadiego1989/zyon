import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { RecoveryTemplatesPanel } from "./RecoveryTemplatesPanel.js";
const state = {
  saved: {
    email: { subject: "Pedido", body: "{{link}}" },
    whatsapp: {
      body: "{{link}}",
      revision: 1,
      status: "approved",
      rejectionReason: null as string | null,
    },
    effectiveChannel: "email",
  },
};
vi.mock("./useRecoveryTemplates.js", () => ({
  useRecoveryTemplates: () => ({ ...state, draft: state.saved }),
}));
function render(status: string, reason: string | null) {
  Object.assign(state.saved.whatsapp, { status, rejectionReason: reason });
  state.saved.effectiveChannel =
    status === "approved" ? "whatsapp_template" : "email";
  return renderToStaticMarkup(<RecoveryTemplatesPanel apiBaseUrl="" />);
}
it("REC-01 approved template hides previous rejection", () => {
  const html = render("approved", "antiga");
  expect(html).toContain("Aprovado pela Meta");
  expect(html).not.toContain("antiga");
});
it("REC-02 empty or NONE sentinel does not create a label", () => {
  for (const reason of [" NONE ", "none", "", null, "   "])
    expect(render("rejected", reason)).not.toContain("Motivo informado");
});
it("REC-03 rejected template explains decision", () => {
  expect(render("rejected", " Texto repetido ")).toContain(
    "Motivo informado: Texto repetido"
  );
});
it("REC-04 explains both conditions for email fallback", () => {
  expect(render("submitted", null)).toContain(
    "contato autorizado e serviço de envio configurado"
  );
});
