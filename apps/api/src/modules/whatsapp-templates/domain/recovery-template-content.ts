import { BadRequestException } from "@nestjs/common";

export const RECOVERY_TEMPLATE_DEFAULTS = {
  email: {
    subject: "{{storeName}} | Continue de onde parou",
    body: "Olá, {{buyerName}}!\n\nSua próxima escolha começa onde você parou. Acesse seu carrinho na {{storeName}} para revisar os itens e conferir as opções de entrega e pagamento antes de concluir a compra.\n\nContinue quando for o melhor momento para você.\n\n{{link}}\n\nAté breve,\nEquipe {{storeName}}",
  },
  whatsapp: { body: "Olá, {{buyerName}}! Aqui é da {{storeName}}.\n\nQuer continuar sua compra? Pelo link abaixo, você pode revisar seu carrinho e conferir as opções de entrega e pagamento antes de finalizar.\n\n{{link}}\n\nContinue no seu tempo. Será um prazer receber seu pedido." },
};

export interface RecoveryTemplateEdit {
  email: { subject: string; body: string };
  whatsapp: { body: string; revision: number };
}

export function validateRecoveryChannel(channel: string, value: unknown) {
  if (channel !== "whatsapp" && channel !== "email") throw new BadRequestException("invalid_template_channel");
  const input = value as { body?: unknown; subject?: unknown } | null;
  const text = (raw: unknown, max: number, field: string) => {
    if (typeof raw !== "string" || !raw.trim()) throw new BadRequestException("invalid_template_text");
    if (Array.from(raw).length > max) throw new BadRequestException(field + "_too_long");
    if (/[{}]/.test(raw.replace(/\{\{(buyerName|storeName|link)\}\}/g, ""))) throw new BadRequestException("unsupported_template_variable");
    return raw.trim();
  };
  const body = text(input?.body, channel === "email" ? 10_000 : 1024, channel + "_body");
  if (!body.includes("{{link}}")) throw new BadRequestException("recovery_link_required");
  if (channel === "whatsapp") return { body };
  const subject = text(input?.subject, 150, "email_subject");
  if (/[\r\n]/.test(subject)) throw new BadRequestException("invalid_email_subject");
  return { subject, body };
}

export function validateRecoveryTemplateEdit(value: unknown): RecoveryTemplateEdit {
  if (!value || typeof value !== "object") throw new BadRequestException("invalid_template");
  const input = value as RecoveryTemplateEdit;
  const email = validateRecoveryChannel("email", input.email);
  const whatsapp = validateRecoveryChannel("whatsapp", input.whatsapp);
  if (!Number.isSafeInteger(input.whatsapp?.revision) || input.whatsapp.revision < 1) throw new BadRequestException("invalid_template_revision");
  return { email: { subject: email.subject!, body: email.body }, whatsapp: { body: whatsapp.body, revision: input.whatsapp.revision } };
}

export function prepareRecoveryWhatsApp(body: string) {
  const variableMap: Record<string, string> = {};
  const sampleVariables: Record<string, string> = {};
  const positions = new Map<string, number>();
  const metaBody = body.replace(/\{\{(buyerName|storeName|link)\}\}/g, (_, name: string) => {
    if (!positions.has(name)) {
      const pos = positions.size + 1;
      positions.set(name, pos);
      variableMap[String(pos)] = name;
      sampleVariables[String(pos)] = name === "buyerName" ? "Ana" : name === "storeName" ? "Casa Aurora" : "https://loja.example/carrinho";
    }
    return `{{${positions.get(name)}}}`;
  });
  return { metaBody, variableMap, sampleVariables };
}

export function renderRecoveryText(body: string, variables: Record<string, string | number | undefined>) {
  return body.replace(/\{\{(buyerName|storeName|link)\}\}/g, (_, name: string) => String(variables[name] ?? (name === "buyerName" ? "Cliente" : name === "storeName" ? "nossa loja" : "")));
}
