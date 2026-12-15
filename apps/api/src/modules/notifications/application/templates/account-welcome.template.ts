import { emailHttpsLink, emailParagraph, emailText, renderTransactionalEmail } from "../../../../shared/email/transactional-email.js";
export function renderAccountWelcomeEmail(input: {
  audience: "buyer" | "merchant"; name?: string; merchantName?: string; link: string;
}): { subject: string; html: string; text: string } {
  const merchant = input.audience === "merchant";
  const subject = merchant ? "Boas-vindas à Zyon. Vamos preparar sua loja?" : `Boas-vindas à ${input.merchantName || "Zyon"}!`;
  const greeting = input.name?.trim() ? `Olá, ${input.name.trim()}!` : "Olá!";
  const intro = merchant ? "Sua conta na Zyon foi criada. Agora você pode preparar sua loja e organizar suas vendas em um só lugar."
    : "Sua conta foi criada com sucesso. Que bom ter você por aqui.";
  const steps = merchant ? ["Cadastre seus produtos e personalize a apresentação da loja.", "Configure os recebimentos para oferecer os meios de pagamento aos clientes.", "Conecte os canais que você quiser usar no atendimento."]
    : ["Acompanhe seus pedidos pela sua área de compras.", "Confira os dados da sua conta e mantenha suas informações atualizadas.", "Quando precisar, fale com a loja pelo atendimento."];
  const label = merchant ? "Configurar minha loja" : input.merchantName ? "Voltar à loja" : "Acessar a Zyon";
  const link = emailHttpsLink(input.link);
  const note = "Este email confirma a criação da sua conta. Nunca compartilhe senhas ou códigos de acesso. Se não reconhece este cadastro, entre em contato pelo atendimento.";
  return { subject: subject.replace(/[\r\n]/g, " "), text: `${greeting}\n\n${intro}\n\n${steps.map((step, index) => `${index + 1}. ${step}`).join("\n")}\n\n${label}: ${link}\n\n${note}`,
    html: renderTransactionalEmail({ title: subject, preheader: merchant ? "Sua conta está pronta. Comece pela configuração da loja." : "Sua conta está pronta. Aproveite uma compra mais organizada.",
      eyebrow: "Boas-vindas", heading: merchant ? "Sua loja começa aqui." : "Que bom ter você por aqui.", merchantBranding: !merchant && !!input.merchantName,
      bodyHtml: emailParagraph(emailText(greeting)) + emailParagraph(emailText(intro))
        + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;margin:24px 0 0;background:#eff6f1;border:1px solid #d5e5da;border-radius:12px">${steps.map((step, index) => `<tr><td width="32" valign="top" style="padding:${index ? "8px" : "22px"} 0 8px 22px;color:#205c45;font-size:15px;line-height:24px;font-weight:700">0${index + 1}</td><td style="padding:${index ? "8px" : "22px"} 22px ${index === steps.length - 1 ? "22px" : "8px"} 12px;font-size:14px;line-height:24px;color:#36493d">${emailText(step)}</td></tr>`).join("")}</table>`,
      action: { label, href: link }, note,
    }),
  };
}
