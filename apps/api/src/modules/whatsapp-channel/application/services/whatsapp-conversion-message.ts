import type { ConversionView } from "@zyon/shared-types";

const money = (cents: number) => (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const deadline = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short",
});

export function conversionMessage(view: ConversionView) {
  const lines: string[] = [];
  const choices: { label: string; decision: "accept" | "decline" }[] = [];
  const { shipping, cashback, action, savingsCents, payment, review } = view;
  if (shipping?.gapCents) lines.push(`Faltam ${money(shipping.gapCents)} para frete grátis.`);
  else if (shipping?.state === "applied") lines.push("Frete grátis aplicado.");
  if (cashback?.gapCents) lines.push(`Faltam ${money(cashback.gapCents)} para ganhar cashback.`);
  else if (cashback?.projectedCents) lines.push(`Cashback previsto para usar depois: ${money(cashback.projectedCents)}.`);
  if (savingsCents) lines.push(`Economia nesta compra: ${money(savingsCents)}.`);
  if (payment) lines.push(...payment);
  if (review) lines.push(`Avaliação de cliente: “${review.text}”`);
  if (action && (!action.expiresAt || Date.parse(action.expiresAt) > Date.now())) {
    const coupon = action.kind === "coupon";
    lines.push(coupon ? `Cupom *${action.code}* · ${action.benefit}` : `*${action.name}* por ${money(action.priceCents)}`);
    if (action.expiresAt) lines.push(`Válido até ${deadline.format(new Date(action.expiresAt))} (horário de Brasília).`);
    choices.push({ label: coupon ? "Aplicar cupom" : "Adicionar", decision: "accept" },
      { label: "Agora não", decision: "decline" });
  }
  return { text: lines.join("\n"), choices };
}
