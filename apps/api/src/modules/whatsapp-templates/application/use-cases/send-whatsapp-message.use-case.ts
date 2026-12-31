import { resolveTemplateEmailSubject, resolveTemplateEmailBody } from "../../domain/email-template-copy.js";
import { prepareRecoveryMedia } from "../../infrastructure/adapters/recovery-media.js";
import { boundCart } from "../../infrastructure/adapters/recovery-cart-binding.js";
import { whatsappE164 } from "../../../whatsapp-channel/domain/services/whatsapp-phone.js";
import { RECOVERY_CTA } from "../../../../shared/whatsapp/recovery-cart-flow.js";
import { recoveryVisualModel } from "../../domain/recovery-visual.js";
import { Injectable, Inject, Optional, Logger } from "@nestjs/common";
import {
  WHATSAPP_TEMPLATE_REPOSITORY,
  type WhatsAppTemplateRepositoryPort,
  type WhatsAppTemplateRecord,
} from "../../domain/ports/whatsapp-template-repository.port.js";
import {
  WHATSAPP_TEMPLATE_SENDER,
  type WhatsAppTemplateSenderPort,
} from "../../domain/ports/whatsapp-template-sender.port.js";
import { WHATSAPP_SENDER_PORT, type WhatsAppSenderPort } from "../../../notifications/domain/ports/whatsapp-sender.port.js";
import { EMAIL_SENDER_PORT, type EmailSenderPort } from "../../../notifications/domain/ports/email-sender.port.js";
import type { WhatsAppTemplateType } from "../../domain/catalog/template-types.js";
import { WHATSAPP_CONFIG_REPOSITORY, type WhatsAppConfigRepository } from "../../../whatsapp-channel/domain/ports/whatsapp-config-repository.port.js";
import { connectedMetaCloudRecoveryCredentials, isApprovedSalesTemplate, isApprovedSalesTemplateIdentity } from "../../domain/services/recovery-whatsapp-policy.js";
import { renderRecoveryEmail } from "../../domain/recovery-email.js";
import type { PrismaClient } from "@prisma/client";
import { PRISMA_CLIENT } from "../../../../shared/persistence/persistence.module.js";
import { RecoveryMessageJournal } from "../../../cart-recovery/infrastructure/recovery-message-journal.js";
import { normalizeRecoveryRecipient } from "../../domain/services/recovery-whatsapp-policy.js";
import { templateDispatchDigest } from "../../domain/services/template-dispatch-binding.js";

import { RecoveryVersionResolver } from "../../../cart-recovery/application/services/recovery-version-resolver.js";

export type WhatsAppProvider = "email" | "bubblewhats" | "meta";

/**
 * Reads the WhatsApp provider from env. Prefers WHATSAPP_PROVIDER, falls back to
 * the legacy POST_SALE_WHATSAPP_PROVIDER. Recovery uses the merchant connection instead.
 */
export function resolveWhatsAppProvider(): WhatsAppProvider {
  const raw = (process.env.WHATSAPP_PROVIDER || process.env.POST_SALE_WHATSAPP_PROVIDER || "email")
    .trim()
    .toLowerCase();
  return raw === "meta" || raw === "meta_cloud" ? "meta" : raw === "bubblewhats" ? "bubblewhats" : "email";
}

export interface SendWhatsAppMessageInput {
  merchantId: string;
  correlationId?: string;
  recoveryStep?: number;
  type: WhatsAppTemplateType;
  toPhone?: string;
  /** Semantic variables: buyerName, productName, coupon, discountPercent, orderId, trackingCode, link. */
  variables?: Record<string, string | number | undefined>;
  /** Fallback email recipient when WhatsApp can't be used safely. */
  fallbackEmail?: string;
  /** Subject for the email fallback. */
  emailSubject?: string;
  /** Pre-rendered text for the email fallback body. */
  freeformText?: string;
  /** Server-only eligibility guard, re-run immediately before physical dispatch. */
  assertDispatchAuthorized?: (channel?: "whatsapp" | "email") => Promise<void>;
}

export interface SendWhatsAppMessageResult {
  channel: "whatsapp_template" | "email" | "bubblewhats" | "none";
  status: "sent" | "skipped" | "failed" | "uncertain";
  messageId?: string;
  templateRevision?: number;
  reason?: string;
  fallbackReason?: string;
}

/** Official Meta templates for sales automation; uncertain acceptance never switches channels. */
@Injectable()
export class SendWhatsAppMessageUseCase {

  constructor(
    @Inject(WHATSAPP_TEMPLATE_REPOSITORY)
    private readonly templates: WhatsAppTemplateRepositoryPort,
    @Optional()
    @Inject(WHATSAPP_TEMPLATE_SENDER)
    private readonly templateSender?: WhatsAppTemplateSenderPort,
    @Optional()
    @Inject(WHATSAPP_SENDER_PORT)
    private readonly bubbleSender?: WhatsAppSenderPort,
    @Optional()
    @Inject(EMAIL_SENDER_PORT)
    private readonly email?: EmailSenderPort,
    @Optional()
    @Inject(WHATSAPP_CONFIG_REPOSITORY)
    private readonly configRepo?: WhatsAppConfigRepository,
    @Optional() @Inject(PRISMA_CLIENT) private readonly prisma?: PrismaClient,
    @Optional() @Inject(RecoveryVersionResolver) private readonly versions?: RecoveryVersionResolver,
  ) {}

  async execute(input: SendWhatsAppMessageInput): Promise<SendWhatsAppMessageResult> {
    if (input.type === "support_case_alert") return { channel: "none", status: "skipped", reason: "private_staff_alert_required" };
    if (input.type === "cart_recovery") {
      try {
        const link = new URL(String(input.variables?.link ?? ""));
        if (link.protocol !== "https:" || link.username || link.password) throw new Error();
      } catch { return { channel: "none", status: "skipped", reason: "recovery_link_invalid" }; }
    }
    if (this.versions && input.type === "cart_recovery" && (input.correlationId || input.recoveryStep !== undefined)) {
      if (!input.correlationId || !input.assertDispatchAuthorized) {
        return { channel: "none", status: "skipped", reason: "notification_authority_changed" };
      }
      if (input.recoveryStep === undefined || ![0, 1, 2].includes(input.recoveryStep)) {
        return { channel: "none", status: "skipped", reason: "invalid_recovery_step" };
      }
      const previous = await this.prisma?.recoveryMessage.findFirst({
        where: { merchantId: input.merchantId, correlationId: input.correlationId, status: { not: "skipped" } },
        select: { status: true, channel: true },
      });
      if (previous) {
        const uncertain = ["dispatching", "unknown"].includes(previous.status);
        return { channel: previous.channel === "email" ? "email" : "whatsapp_template",
          status: uncertain ? "uncertain" : "skipped",
          reason: uncertain ? "provider_acceptance_unknown" : "recovery_already_submitted" };
      }
      const result = await this.sendSalesMessage(input);
      // A revision can change during the last read. Only a proven pre-POST skip may resolve again.
      if (result.status === "skipped" && result.reason === "template_revision_changed") return this.sendSalesMessage(input);
      return result;
    }
    return this.sendSalesMessage(input);
  }

  private async sendSalesMessage(input: SendWhatsAppMessageInput): Promise<SendWhatsAppMessageResult> {
    let fallbackReason = input.toPhone?.trim() ? "whatsapp_sender_unavailable" : "whatsapp_contact_unavailable";
    if (input.toPhone?.trim() && this.templateSender && this.configRepo) {
      fallbackReason = "meta_connection_unavailable";
      const config = await this.configRepo.findByMerchantId(input.merchantId).catch(() => {
        fallbackReason = "whatsapp_connection_lookup_unavailable"; return null;
      });
      const connection = connectedMetaCloudRecoveryCredentials(config, input.merchantId);
      if (connection) {
        fallbackReason = "approved_template_unavailable";
        const selection = this.versions && input.type === "cart_recovery" && input.recoveryStep !== undefined
          ? await this.versions.resolve(input.merchantId, input.recoveryStep, "whatsapp", connection.wabaId) : null;
        if (selection && !selection.template && !selection.allowEmail) {
          return { channel: "none", status: "skipped", reason: selection.reason };
        }
        if (selection?.reason) fallbackReason = selection.reason;
        const version = selection?.source === "step" ? { templateRevision: selection.template?.metaRevision } : {};
        const template = selection ? selection.template : await this.templates
          .findByMerchantAndType(input.merchantId, input.type, "whatsapp")
          .catch(() => { fallbackReason = "whatsapp_template_lookup_unavailable"; return null; });
        if (template && input.type === "cart_recovery" && !hasRecoveryLinkSlot(template)) fallbackReason = "recovery_template_link_missing";
        const approvalPolicy = input.type === "cart_recovery" ? isApprovedSalesTemplateIdentity : isApprovedSalesTemplate;
        if (approvalPolicy(template, input.merchantId, input.type, connection.wabaId)
          && (input.type !== "cart_recovery" || hasRecoveryLinkSlot(template))) {
          const variables = this.resolveVariables(template, input.variables ?? {});
          const journal = this.prisma && input.type === "cart_recovery" && input.correlationId ? new RecoveryMessageJournal(this.prisma) : null;
          const model = selection?.visualName && template.metaTemplateBody
            ? recoveryVisualModel(template.twilioContentSid, template.metaTemplateBody) : undefined;
          let visual: { name: string; mediaId: string; summary: string; subtotal: string } | undefined;
          const destination = config?.whatsappNumber && whatsappE164(config.whatsappNumber);
          const nativeLink = destination && String(input.variables?.link) === "https://wa.me/" + destination.slice(1) + "?text=Ver+carrinho";
          const cart = nativeLink && selection?.cartFlows?.length && input.assertDispatchAuthorized && input.correlationId && this.prisma
            ? await boundCart(this.prisma, input.merchantId, config!.id, input.toPhone, input.correlationId, input.recoveryStep!).catch(() => undefined)
            : undefined;
          const withPhoto = cart && selection?.cartFlows?.find(flow => flow.image);
          if (((model && model.name === selection?.visualName) || withPhoto) && input.assertDispatchAuthorized && input.correlationId && this.prisma) {
            try { await input.assertDispatchAuthorized("whatsapp"); }
            catch { return { channel: "none", status: "skipped", reason: "notification_authority_changed" }; }
            const photo = await prepareRecoveryMedia(this.prisma, input.merchantId, input.correlationId, input.recoveryStep!, connection)
              .catch(() => undefined);
            if (photo) visual = { name: withPhoto?.name ?? model!.name, ...photo };
            else Logger.warn("recovery_visual_unavailable", "SendWhatsAppMessageUseCase");
          }
          const flow = cart && (visual && withPhoto ? withPhoto : selection?.cartFlows?.find(option => !option.image));
          const rendered = (template.metaTemplateBody ?? template.body).replace(/\{\{(\d+)\}\}/g, (_, key: string) => variables[key] ?? "");
          const flowBody = flow && cart ? flow.text.replace(/\{\{(\d+)\}\}/g, (_, n) => variables[flow.slots[Number(n)-1]] ?? "")
            + "\n[" + RECOVERY_CTA + "]\n" + cart.summary + "\nSubtotal dos produtos · " + cart.subtotal : undefined;
          const recordId = journal ? await journal.prepare(input.merchantId, input.correlationId!, "whatsapp_template", {
            name: String(input.variables?.buyerName ?? "") || null, email: input.fallbackEmail ?? null,
            phone: input.toPhone ?? null, recipient: normalizeRecoveryRecipient(input.toPhone!) ?? input.toPhone!,
            body: flowBody ?? (visual ? "🛒 *Seu carrinho*\n" + visual.summary + "\n*Subtotal dos produtos* · " + visual.subtotal + "\n\n" + rendered : rendered),
            subject: null, template: flow?.name ?? visual?.name ?? template.twilioContentSid,
            step: input.recoveryStep,
            template_source: selection && selection.source !== "none" ? selection.source : undefined,
            template_revision: version.templateRevision,
            providerAccountId: selection ? connection.phoneNumberId : undefined,
          }, config!.id) : null;
          try {
            const result = await this.templateSender.sendTemplate({
              merchantId: input.merchantId,
              ...(input.correlationId ? { correlationId: input.correlationId } : {}),
              type: input.type,
              toNumber: input.toPhone,
              contentSid: template.twilioContentSid,
              language: template.metaLanguage ?? "pt_BR",
              contentVariables: variables,
              ...(selection && selection.source !== "none" ? {
                expectedRecovery: { ...(flow && cart && recordId ? { cartButton: {
                  ...flow, token: "rc1:" + recordId, summary: cart.summary, subtotal: cart.subtotal,
                  ...(flow.image ? {mediaId:visual!.mediaId} : {}),
                } } : visual ? { visual } : {}), step: input.recoveryStep!, source: selection.source, id: template.id, variables: { ...variables } },
              } : {}),
              ...(journal || selection ? { expectedConnection: { configId: config!.id, wabaId: connection.wabaId, phoneNumberId: connection.phoneNumberId },
                expectedTemplate: { revision: template.metaRevision ?? 0, bodyDigest: templateDispatchDigest(template) } } : {}),
              ...(input.assertDispatchAuthorized ? { assertDispatchAuthorized: async () => {
                if (flow && cart) {
                  const latest = await boundCart(this.prisma!, input.merchantId, config!.id, input.toPhone!, input.correlationId!, input.recoveryStep!);
                  if (!latest || latest.conversation !== cart.conversation || latest.summary !== cart.summary || latest.subtotal !== cart.subtotal) {
                    throw new Error("recovery_cart_changed");
                  }
                }
                await input.assertDispatchAuthorized!("whatsapp");
              } } : {}),
            });
            if (journal && recordId) await journal.complete(recordId, result);
            if ((result.status === "sent" || result.status === "queued") && result.messageId?.trim()) {
              return { ...version, channel: "whatsapp_template", status: "sent", messageId: result.messageId };
            }
            if (result.status === "failed") {
              if (!selection && result.acceptance === "not_accepted" && !result.messageId?.trim()) {
                return this.sendFallbackEmail(input, result.reason ?? "provider_rejected");
              }
              return { ...version, channel: "whatsapp_template", status: "failed", reason: result.reason ?? "provider_rejected" };
            }
            // Skipped also proves that dispatch never occurred. Every other
            // unconfirmed result must be reconciled on the original channel.
            if (result.status !== "skipped" || result.messageId?.trim()) {
              return { ...version, channel: "whatsapp_template", status: "uncertain", reason: result.reason ?? "provider_acceptance_unknown" };
            }
            if (selection && ["template_revision_changed", "notification_authority_changed"].includes(result.reason ?? "")) {
              return { channel: "none", status: "skipped", reason: result.reason };
            }
            fallbackReason = result.reason ?? "whatsapp_dispatch_skipped";
          } catch {
            if (journal && recordId) await journal.complete(recordId, { status: "uncertain", reason: "provider_acceptance_unknown" });
            return { ...version, channel: "whatsapp_template", status: "uncertain", reason: "provider_acceptance_unknown" };
          }
        }
      }
    }
    return this.sendFallbackEmail(input, fallbackReason);
  }

  private async sendFallbackEmail(input: SendWhatsAppMessageInput, fallbackReason: string): Promise<SendWhatsAppMessageResult> {
    const result = await this.sendEmail(input);
    return input.type === "cart_recovery" ? { ...result, fallbackReason } : result;
  }

  private async sendEmail(input: SendWhatsAppMessageInput): Promise<SendWhatsAppMessageResult> {
    let templateRevision: number | undefined;
    let templateSource: "step" | "legacy" | undefined;
    let selectedId: string | undefined;
    const step = this.versions && input.type === "cart_recovery" ? input.recoveryStep : undefined;
    if (input.fallbackEmail && this.email) {
      let template;
      try {
        const selection = step === undefined ? null : await this.versions!.resolve(input.merchantId, step, "email");
        if (selection && !selection.allowEmail) return { channel: "none", status: "skipped", reason: selection.reason };
        template = selection ? selection.template : await this.templates.findByMerchantAndType(input.merchantId, input.type, "email");
        selectedId = template?.id;
        if (selection && selection.source !== "none") templateSource = selection.source;
        if (selection?.source === "step") templateRevision = template?.metaRevision;
      }
      catch { return { channel: "none", status: "skipped", reason: "email_template_unavailable" }; }
      if (template?.merchantId === input.merchantId && template.type === input.type && template.channel === "email") {
        if (!template.isActive) return { channel: "none", status: "skipped", reason: "email_template_disabled" };
        input = { ...input, freeformText: this.renderText(resolveTemplateEmailBody(input.type, template.body), input.variables ?? {}),
          emailSubject: resolveTemplateEmailSubject(input.type, template.subject, input.variables) };
      }
    }
    if (input.fallbackEmail && this.email && input.freeformText) {
      try { await input.assertDispatchAuthorized?.("email"); }
      catch { return { channel: "none", status: "skipped", reason: "notification_authority_changed" }; }
      const html = input.freeformText.replace(/&/g, "&amp;").replace(/</g, "&lt;")
        .replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;").replace(/\n/g, "<br>");
      let result;
      const journal = this.prisma && input.type === "cart_recovery" && input.correlationId ? new RecoveryMessageJournal(this.prisma) : null;
      const recordId = journal ? await journal.prepare(input.merchantId, input.correlationId!, "email", {
        name: String(input.variables?.buyerName ?? "") || null, email: input.fallbackEmail,
        phone: input.toPhone ?? null, recipient: input.fallbackEmail, body: input.freeformText,
        step, template_source: templateSource, template_revision: templateRevision,
        subject: resolveTemplateEmailSubject(input.type, input.emailSubject, input.variables), template: null,
      }) : null;
      if (step !== undefined) {
        let reason: string | undefined;
        try {
          const current = await this.versions!.resolve(input.merchantId, step, "email");
          if (!current.allowEmail || current.template?.id !== selectedId) reason = "template_revision_changed";
          await input.assertDispatchAuthorized!("email");
        } catch { reason = "notification_authority_changed"; }
        if (reason) {
          if (journal && recordId) await journal.complete(recordId, { status: "skipped", reason });
          return { channel: "none", status: "skipped", reason };
        }
      }
      const version = templateRevision !== undefined ? { templateRevision } : {};
      try {
        result = await this.email.send({
          to: input.fallbackEmail,
          merchantId: input.merchantId,
          subject: resolveTemplateEmailSubject(input.type, input.emailSubject, input.variables),
          html: input.type === "cart_recovery"
            ? renderRecoveryEmail(input.freeformText, String(input.variables?.storeName ?? "Sua loja"), input.variables?.link == null ? undefined : String(input.variables.link))
            : `<p>${html}</p>`,
          requireDelivery: true,
        });
        if (journal && recordId) await journal.complete(recordId, result);
      } catch (error) {
        if (journal && recordId) await journal.complete(recordId, { status: "uncertain", reason: "provider_acceptance_unknown" });
        return { ...version, channel: "email", status: "uncertain", reason: "provider_acceptance_unknown" };
      }
      if (result.messageId?.trim() && (result.status === "sent" || result.status === "queued")) {
        return { ...version, channel: "email", status: "sent", messageId: result.messageId };
      }
      {
        if (result.status === "skipped" && !result.messageId) return { channel: "none", status: "skipped", reason: "email_not_configured" };
        return { ...version, channel: "email", status: "uncertain", reason: "provider_acceptance_unknown" };
      }
    }

    return { channel: "none", status: "skipped", reason: "no_reachable_channel" };
  }

  private renderText(body: string, vars: Record<string, string | number | undefined>) {
    return body.replace(/\{\{(\w+)\}\}/g, (_, key: string) => String(vars[key] ?? (key === "buyerName" ? "Cliente" : key === "storeName" ? "nossa loja" : "")));
  }

  /** Map the template's positional slots to runtime values from `variables`. */
  private resolveVariables(
    tpl: WhatsAppTemplateRecord,
    vars: Record<string, string | number | undefined>
  ): Record<string, string> {
    const map = tpl.metaVariableMap ?? {};
    const coupon = vars["coupon"] != null ? String(vars["coupon"]) : "";
    const discount = vars["discount"] != null ? String(vars["discount"]) : vars["discountPercent"] != null ? `${vars["discountPercent"]}%` : "";
    const values: Record<string, string> = {
      otpCode: vars["otpCode"] != null ? String(vars["otpCode"]) : "",
      cashbackAmount: vars["cashbackAmount"] != null ? String(vars["cashbackAmount"]) : "",
      cashbackExpiresAt: vars["cashbackExpiresAt"] != null ? String(vars["cashbackExpiresAt"]) : "",
      appointmentSummary: vars["appointmentSummary"] != null ? String(vars["appointmentSummary"]) : "",
      buyerName: vars["buyerName"] != null ? String(vars["buyerName"]) : "Cliente",
      storeName: vars["storeName"] != null ? String(vars["storeName"]) : "nossa loja",
      productName: vars["productName"] != null ? String(vars["productName"]) : "seu pedido",
      orderId: vars["orderId"] != null ? String(vars["orderId"]) : "",
      trackingCode: vars["trackingCode"] != null ? String(vars["trackingCode"]) : "",
      total: vars["total"] != null ? String(vars["total"]) : "",
      amount: vars["amount"] != null ? String(vars["amount"]) : "",
      totalPaid: vars["totalPaid"] != null ? String(vars["totalPaid"]) : "",
      receiptSummary: vars["receiptSummary"] != null ? String(vars["receiptSummary"]) : "",
      coupon,
      couponBlock: vars["couponBlock"] != null ? String(vars["couponBlock"]) : coupon ? `${coupon}${discount ? ` (${discount} OFF)` : ""}` : "Consulte as condições disponíveis na loja.",
      discount,
      link: vars["link"] != null ? String(vars["link"]) : "",
    };
    const out: Record<string, string> = {};
    for (const [pos, name] of Object.entries(map)) out[pos] = values[name] ?? "";
    return out;
  }
}

/** The approved BODY must contain the positional slot receiving the actual recovery URL. */
export function hasRecoveryLinkSlot(template: Pick<WhatsAppTemplateRecord, "metaVariableMap" | "metaTemplateBody">): boolean {
  return Object.entries(template.metaVariableMap ?? {}).some(([position, name]) =>
    name === "link" && /^[1-9][0-9]*$/.test(position) && template.metaTemplateBody?.includes(`{{${position}}}`),
  );
}
