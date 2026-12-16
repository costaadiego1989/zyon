import { createHash } from "node:crypto";
import { authorizationDeadline } from "../../../shared/whatsapp/authorization-deadline.js";
import { emailHttpsLink, emailParagraph, emailText, renderTransactionalEmail } from "../../../shared/email/transactional-email.js";

const week = 7 * 24 * 60 * 60 * 1000;

export function renewalNotice(configId: string, deadline: unknown, now: Date) {
  const date = authorizationDeadline(deadline);
  if (!date || date.getTime() - now.getTime() > week) return null;
  const expired = date <= now;
  const stage = expired ? "expired" : "upcoming";
  const id = "wa-renewal-" + createHash("sha256").update(JSON.stringify([configId, date, stage])).digest("hex");
  const day = date.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
  const time = date.toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" });
  const when = day + " às " + time + " (horário de Brasília)";
  const title = expired ? "A autorização do WhatsApp venceu" : "Renove a autorização do WhatsApp até " + day;
  const body = expired
    ? "A autorização venceu em " + when + ". Renove para voltar a enviar mensagens pela Zyon."
    : "A autorização vence em " + when + ". Renove antes desse prazo para manter os envios da loja.";
  return { id, stage, title, body, expired, expiresAt: date.toISOString() };
}

export function renewalEmail(notice: NonNullable<ReturnType<typeof renewalNotice>>, shop: string, dashboard: string) {
  const href = emailHttpsLink(new URL("/#whatsapp-seller", dashboard).href);
  const label = notice.expired ? "Reconectar WhatsApp" : "Renovar autorização";
  const intro = "Loja " + shop + ". " + notice.body;
  const explanation = "A Meta concedeu à Zyon uma autorização com prazo para enviar mensagens em nome da loja. Quando ela vence, as mensagens dos clientes podem continuar chegando, mas a loja não consegue responder pela Zyon.";
  const steps = "No painel da loja, abra a aba Conexão e clique em “" + label + "”. Na janela da Meta, selecione a mesma empresa e o mesmo número. Não é preciso desconectar antes.";
  const note = "Se você já renovou a autorização, desconsidere este aviso.";
  return {
    subject: notice.title,
    text: [intro, explanation, steps, href, note].join("\n\n"),
    html: renderTransactionalEmail({
      title: notice.title, eyebrow: "WhatsApp Business", heading: notice.title, preheader: notice.body,
      bodyHtml: [intro, explanation, steps].map(line => emailParagraph(emailText(line))).join(""),
      action: { label, href }, note, footerText: "Aviso operacional sobre a conexão da sua loja.",
    }),
  };
}
