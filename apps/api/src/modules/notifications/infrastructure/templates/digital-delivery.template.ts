import { emailHttpsLink, emailParagraph, emailText, renderTransactionalEmail } from "../../../../shared/email/transactional-email.js";

export function renderDigitalDeliveryEmail(input: {
  buyerName?: string | null; productName: string; orderId: string; link: string; expiresAt: Date;
}): { subject: string; html: string; text: string } {
  const link = emailHttpsLink(input.link);
  const expiry = input.expiresAt.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "long", timeStyle: "short" });
  const subject = `Seu produto digital: ${input.productName}`.replace(/[\r\n]/g, " ");
  const greeting = input.buyerName?.trim() ? `Olá, ${input.buyerName.trim()}!` : "Olá!";
  const orderNumber = input.orderId.slice(-8);
  return { subject,
    text: `${greeting}\n\nSeu pagamento foi confirmado e seu conteúdo digital está disponível.\n\nProduto: ${input.productName}\nPedido: #${orderNumber}\nAcesso até ${expiry} (horário de Brasília).\n\nBaixar produto digital: ${link}\n\nGuarde este email. O link é pessoal; não o compartilhe. Se precisar de ajuda, fale com a loja pelo atendimento.`,
    html: renderTransactionalEmail({ title: subject, preheader: `Pagamento confirmado. Seu acesso a ${input.productName} está pronto.`,
      eyebrow: "Acesso digital liberado", heading: "Seu conteúdo já está disponível.", merchantBranding: true,
      bodyHtml: emailParagraph(emailText(greeting)) + emailParagraph("Recebemos a confirmação do seu pagamento. Tudo pronto para você acessar o conteúdo que escolheu.")
        + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;margin:24px 0 0;background:#eff6f1;border:1px solid #d5e5da;border-radius:12px"><tr><td style="padding:22px"><p style="margin:0 0 8px;font-size:11px;line-height:16px;color:#426b54;font-weight:700;letter-spacing:1px">SEU PRODUTO</p><p style="margin:0 0 16px;font-size:20px;line-height:28px;font-weight:700;color:#17231d">${emailText(input.productName)}</p><p style="margin:0 0 8px;font-size:13px;line-height:21px;color:#4c5b52">Pedido <strong>#${emailText(orderNumber)}</strong></p><p style="margin:0;font-size:13px;line-height:21px;color:#4c5b52">Disponível até <strong>${emailText(expiry)}</strong><br>Horário de Brasília</p></td></tr></table>`,
      action: { label: "Baixar produto digital", href: link },
      note: "Guarde este email para acessar novamente. O link é pessoal; não o compartilhe. Se precisar de ajuda, entre em contato pelo atendimento da loja.",
    }),
  };
}
