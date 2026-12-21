import { EMAIL_TEMPLATE_SUBJECTS, POST_SALE_EMAIL_BODIES } from "./email-template-copy.js";
import { BadRequestException } from "@nestjs/common";
import { buildCatalog, categoryFor } from "./catalog/template-catalog.js";
import { WHATSAPP_TEMPLATE_TYPES, isAuthenticationTemplateType, type WhatsAppTemplateType } from "./catalog/template-types.js";
import { RECOVERY_TEMPLATE_DEFAULTS, prepareRecoveryWhatsApp, validateRecoveryTemplateEdit, type RecoveryTemplateEdit } from "./recovery-template-content.js";

import { validateIdlePolicy } from "../../checkout-settings/domain/idle-policy.js";

export function validateRecoveryTone(input: { tone: unknown; customTone?: unknown }) {
  try {
    const policy = validateIdlePolicy({ mode: "ai", tone: input.tone, customTone: input.customTone });
    if (policy.mode === "ai") return { tone: policy.tone, customTone: policy.tone === "custom" ? policy.customTone : null };
  } catch {
    throw new BadRequestException("invalid_recovery_tone");
  }
  throw new BadRequestException("invalid_recovery_tone");
}

export { validateRecoveryChannel } from "./recovery-template-content.js";

export function salesTemplateType(type: string): WhatsAppTemplateType {
  if (!(WHATSAPP_TEMPLATE_TYPES as readonly string[]).includes(type)) throw new BadRequestException("unsupported_template_type");
  return type as WhatsAppTemplateType;
}
export function salesDefaults(type: string) {
  if (type === "cart_recovery") return RECOVERY_TEMPLATE_DEFAULTS;
  const def = buildCatalog()[salesTemplateType(type)];
  return { email: { subject: EMAIL_TEMPLATE_SUBJECTS[def.type], body: POST_SALE_EMAIL_BODIES[def.type] ?? def.freeformBody }, whatsapp: { body: def.freeformBody } };
}
const samples: Record<string, string> = { alertName: "MarketplaceOutboxDeliveryFailures", alertStatus: "ativo", alertSeverity: "crítica", observedAt: "03/10/2026, 10:00", decisionReason: "A loja confirmou a análise e informará a próxima etapa na conversa.", merchantName: "Loja Exemplo", planName: "Growth", expiresAt: "21/09/2026, 10:00", dashboardLink: "https://app.zyon-payments.com.br/#billing-plans", buyerName: "Ana", storeName: "Loja Exemplo", productName: "Camiseta", orderId: "PED-123", trackingCode: "BR123456789", otpCode: "123456", couponBlock: "Cupom VOLTE10: 10% de desconto", coupon: "VOLTE10", discount: "10%", link: "https://loja.exemplo/pedido" };
// Cashback variables belong only to their declared marketing templates; they
// cannot turn an operational/utility template into promotional content.
const scopedSamples: Partial<Record<WhatsAppTemplateType, Record<string, string>>> = {
  service_appointment_notice: { appointmentSummary: "Consulta com profissional em 03/01/2030, 10:00, America/Sao_Paulo. Valor R$ 50,00. Pagamento no atendimento: pendente." },
  campaign_ready:{campaignName:'Coleção verão',campaignVersion:'b541e8027a19',campaignReviewLink:'https://app.zyon-payments.com.br/#meta-ads-agent?store=loja_exemplo&campaign=campanha_exemplo&proposal=proposta_exemplo'},
  cashback_available: { cashbackAmount: "R$ 10,00" },
  cashback_expiring: { cashbackAmount: "R$ 10,00", cashbackExpiresAt: "21/11/2026" },
};
export function prepareSalesWhatsApp(type: string, body: string) {
  const templateType = salesTemplateType(type);
  if ((type.startsWith("return_") || type === "exchange_completed") && /\{\{(?:couponBlock|coupon|discount)\}\}/.test(body)) throw new BadRequestException("transactional_template_required");
  if (type === "cart_recovery") return { ...prepareRecoveryWhatsApp(body), category: "MARKETING" };
  const allowedSamples = { ...samples, ...scopedSamples[templateType] };
  if (type === "fiscal_invoice" && (!/nota fiscal/i.test(body) || !body.includes("{{orderId}}") || !body.includes("{{link}}") || /{{(?:couponBlock|coupon|discount)}}/.test(body))) throw new BadRequestException("invalid_fiscal_template");
  const positions = new Map<string, number>();
  const variableMap: Record<string, string> = {};
  const sampleVariables: Record<string, string> = {};
  const metaBody = body.replace(/\{\{(\w+)\}\}/g, (_, name: string) => {
    if (!Object.hasOwn(allowedSamples, name)) throw new BadRequestException("unsupported_template_variable");
    if (!positions.has(name)) positions.set(name, positions.size + 1);
    const pos = String(positions.get(name));
    variableMap[pos] = name;
    sampleVariables[pos] = allowedSamples[name];
    return `{{${pos}}}`;
  });
  if (/[{}]/.test(metaBody.replace(/\{\{\d+\}\}/g, ""))) throw new BadRequestException("unsupported_template_variable");
  const promotional = /\{\{(?:couponBlock|coupon|discount)\}\}/.test(body);
  return { metaBody, variableMap, sampleVariables, category: promotional ? "MARKETING" : categoryFor(salesTemplateType(type)) };
}
export function validateSalesEdit(type: string, value: unknown): RecoveryTemplateEdit {
  salesTemplateType(type);
  if (type === "cart_recovery") return validateRecoveryTemplateEdit(value);
  if (!value || typeof value !== "object") throw new BadRequestException("invalid_template");
  const input = value as RecoveryTemplateEdit;
  if (isAuthenticationTemplateType(type) && input.whatsapp?.body?.trim() !== salesDefaults(type).whatsapp.body) throw new BadRequestException("authentication_template_fixed");
  const text = (value: unknown, max: number, subject = false) => {
    if (typeof value !== "string" || !value.trim() || value.length > max) throw new BadRequestException("invalid_template_text");
    if (type === "fiscal_invoice" && subject) {
      for (const match of value.matchAll(/\{\{(\w+)\}\}/g)) if (!Object.hasOwn(samples, match[1])) throw new BadRequestException("unsupported_template_variable");
      if (/[{}]/.test(value.replace(/\{\{\w+\}\}/g, ""))) throw new BadRequestException("unsupported_template_variable");
    } else prepareSalesWhatsApp(type, value);
    return value.trim();
  };
  if (type.startsWith("return_") || type === "exchange_completed") {
    for (const variable of ["orderId", "productName", "decisionReason", "link"]) {
      if (!input.whatsapp?.body?.includes(`{{${variable}}}`)) throw new BadRequestException("return_template_variables_required");
    }
  }
  const subject = text(input.email?.subject, 150, true);
  if (/[\r\n]/.test(subject)) throw new BadRequestException("invalid_email_subject");
  if (!Number.isSafeInteger(input.whatsapp?.revision) || input.whatsapp.revision < 1) throw new BadRequestException("invalid_template_revision");
  return { email: { subject, body: text(input.email?.body, 10000) }, whatsapp: { body: text(input.whatsapp?.body, 1024), revision: input.whatsapp.revision } };
}
