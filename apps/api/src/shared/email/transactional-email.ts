import { MERCHANT_EMAIL_FOOTER_SLOT, MERCHANT_EMAIL_HEADER_SLOT } from "./merchant-email-branding.js";

export const emailText = (value: string): string => value.replace(/[&<>"']/g, character => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[character]!);

export function emailHttpsLink(value: string): string {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password) throw new Error("email_link_invalid");
  return url.href;
}

/** Shared table layout and inline styles follow the system's access-code emails. */
export function renderTransactionalEmail(input: {
  title: string; preheader: string; eyebrow: string; heading: string; bodyHtml: string;
  action: { label: string; href: string }; note: string; merchantBranding?: boolean;
  footerText?: string;
}): string {
  const link = emailHttpsLink(input.action.href);
  const header = input.merchantBranding ? MERCHANT_EMAIL_HEADER_SLOT
    : '<p style="margin:0;color:#205c45;font-size:24px;font-weight:700;letter-spacing:-.7px">Zyon</p>';
  const footer = input.merchantBranding ? MERCHANT_EMAIL_FOOTER_SLOT
    : `<p style="margin:0;font-size:12px;line-height:20px;color:#68776d">© ${new Date().getFullYear()} Zyon · ${emailText(input.footerText ?? "Esta mensagem confirma uma ação na sua conta.")}</p>`;
  return `<!doctype html><html lang="pt-BR"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${emailText(input.title)}</title></head>
<body style="margin:0;padding:0;background:#f2f5f3;color:#17231d;font-family:Arial,Helvetica,sans-serif;-webkit-text-size-adjust:100%">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all">${emailText(input.preheader)}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;background:#f2f5f3"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:600px;background:#fff;border:1px solid #dce5de;border-radius:16px;overflow:hidden">
<tr><td style="padding:28px 28px 20px;border-bottom:1px solid #e4eae6">${header}</td></tr>
<tr><td style="padding:32px 28px 28px"><p style="margin:0 0 12px;color:#426b54;font-size:11px;line-height:17px;font-weight:700;letter-spacing:1.6px;text-transform:uppercase">${emailText(input.eyebrow)}</p>
<h1 style="margin:0 0 20px;font-size:29px;line-height:36px;font-weight:700;letter-spacing:-.7px;color:#17231d">${emailText(input.heading)}</h1>
${input.bodyHtml}
<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:28px 0 0"><tr><td bgcolor="#205c45" style="border-radius:8px;background:#205c45"><a href="${emailText(link)}" style="display:inline-block;padding:16px 24px;border:1px solid #205c45;border-radius:8px;color:#fff;text-decoration:none;font-size:15px;line-height:20px;font-weight:700;mso-padding-alt:16px 24px">${emailText(input.action.label)}</a></td></tr></table>
<p style="margin:24px 0 0;font-size:13px;line-height:21px;color:#68776d">Se o botão não abrir, copie este endereço e cole no navegador:</p><p style="margin:8px 0 0;font-size:12px;line-height:20px;overflow-wrap:anywhere;word-break:break-all"><a href="${emailText(link)}" style="color:#205c45">${emailText(link)}</a></p>
</td></tr><tr><td style="padding:22px 28px 26px;background:#f9fbf9;border-top:1px solid #e4eae6"><p style="margin:0;font-size:13px;line-height:21px;color:#5c6a61">${emailText(input.note)}</p></td></tr>
</table><table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:600px;width:100%"><tr><td style="padding:8px 8px 0">${footer}</td></tr></table>
</td></tr></table></body></html>`;
}

export function emailParagraph(content: string): string {
  return `<p style="margin:0 0 16px;font-size:16px;line-height:26px;color:#4c5b52">${content}</p>`;
}
