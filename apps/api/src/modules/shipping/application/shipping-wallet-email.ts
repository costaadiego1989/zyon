import { emailHttpsLink, emailParagraph, emailText, renderTransactionalEmail } from "../../../shared/email/transactional-email.js";
import { formatWalletMoney } from "../domain/shipping-wallet.js";

function alertAmounts(metadata: unknown) {
  if (!metadata || typeof metadata !== "object" || !("balanceCents" in metadata) || !("thresholdCents" in metadata)) return;
  const { balanceCents, thresholdCents } = metadata;
  if (typeof balanceCents !== "number" || !Number.isSafeInteger(balanceCents) ||
      typeof thresholdCents !== "number" || !Number.isSafeInteger(thresholdCents)) return;
  return [
    ["Saldo no momento do alerta", formatWalletMoney(balanceCents)],
    ["Limite configurado", formatWalletMoney(thresholdCents)],
  ];
}

export function renderShippingWalletEmail(alert: { title: string; body: string; metadata: unknown }, rechargeUrl: string) {
  const href = emailHttpsLink(rechargeUrl);
  const subject = alert.title.replace(/[\r\n]/g, " ");
  const amounts = alertAmounts(alert.metadata);
  const intro = amounts
    ? "Adicione créditos à sua carteira do Melhor Envio para continuar comprando etiquetas de frete."
    : alert.body;
  const note = "Use a mesma conta do Melhor Envio conectada à sua loja. Se você já fez a recarga, desconsidere este aviso.";
  const label = "Adicionar créditos";
  const summary = amounts ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"
    style="background:#eff6f1;border:1px solid #d5e5da;border-radius:12px;margin-top:24px">
    ${amounts.map(([name, value], index) => `<tr><td style="padding:14px 18px;color:#36493d;font-size:14px;line-height:21px">
      ${emailText(name)}<br><strong style="font-size:${index ? 18 : 26}px;line-height:34px;color:#205c45">${emailText(value)}</strong>
    </td></tr>`).join("")}</table>` : "";
  return {
    subject,
    text: [subject, intro, ...(amounts ?? []).map(row => row.join(" — ")), label, href, note].join("\n\n"),
    html: renderTransactionalEmail({
      title: subject, eyebrow: "Melhor Envio", heading: "Seu saldo está abaixo do limite.",
      preheader: "Confira o saldo da carteira e adicione créditos para comprar etiquetas de frete.",
      bodyHtml: emailParagraph(emailText(intro)) + summary,
      action: { label, href }, note, footerText: "Você ativou o alerta de saldo baixo em Entregas.",
    }),
  };
}
