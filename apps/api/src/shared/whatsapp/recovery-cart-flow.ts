import { createHash } from "node:crypto";

export const RECOVERY_FLOW_NAME = "zyon_recovery_cart_v1";
export const RECOVERY_CTA = "Ver carrinho";
export const RECOVERY_FLOW_TOKEN = /^rc1:[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;

// A published Flow is immutable. A new layout needs a new name and review.
export function recoveryCartFlowJson() {
  return { version: "7.3", screens: [{
    id: "FIRST_ENTRY_SCREEN", title: "Seu carrinho", terminal: true,
    data: {
      items: { type: "string", __example__: "1× Camiseta azul" },
      subtotal: { type: "string", __example__: "R$ 89,90" },
    },
    layout: { type: "SingleColumnLayout", children: [
      { type: "TextSubheading", text: "Itens no momento do lembrete" },
      { type: "TextBody", text: "${data.items}" },
      { type: "TextSubheading", text: "Subtotal dos produtos" },
      { type: "TextHeading", text: "${data.subtotal}" },
      { type: "TextCaption", text: "Confira no chat os preços e a disponibilidade atuais antes de comprar." },
      { type: "Footer", label: "Atualizar no chat", "on-click-action": {
        name: "complete", payload: { action: "review_cart" },
      } },
    ] },
  }] };
}

export const recoveryFlowHash = () => createHash("sha256").update(JSON.stringify(recoveryCartFlowJson())).digest("hex");

export function recoveryFlowEnabled(merchantId: string) {
  return !!merchantId && !!process.env.WHATSAPP_RECOVERY_FLOW_MERCHANT_IDS?.split(",")
    .some(value => value.trim() === merchantId);
}
