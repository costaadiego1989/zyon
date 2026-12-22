import { prepareSalesWhatsApp, salesDefaults, salesTemplateType, validateRecoveryChannel, validateRecoveryTone } from "../../domain/sales-template-content.js";
import { buildCatalog } from "../../domain/catalog/template-catalog.js";
import { WHATSAPP_TEMPLATE_TYPES } from "../../domain/catalog/template-types.js";
import type { ApprovedTemplateVersion } from "../../domain/ports/whatsapp-template-repository.port.js";
import { BadRequestException, ConflictException, Inject, Injectable } from "@nestjs/common";
import { createHash, randomUUID } from "node:crypto";
import type { PrismaClient, RecoveryTemplateSelection, RecoveryTemplateVersion } from "@prisma/client";
import { PRISMA_CLIENT } from "../../../../shared/persistence/persistence.module.js";
import { type RecoveryTemplateEdit } from "../../domain/recovery-template-content.js";
import type { RecoveryLifecycleRecord, RecoveryLifecycleRepository, TemplateTarget, RecoveryStepEdit } from "../../domain/ports/recovery-template-lifecycle.port.js";

@Injectable()
export class PrismaRecoveryTemplateLifecycleRepository implements RecoveryLifecycleRepository {
  constructor(@Inject(PRISMA_CLIENT) private readonly prisma: PrismaClient) {}

  get steps() { return this; }

  async stepHistory(merchantId: string) {
    const [selections, versions] = await this.prisma.$transaction([
      this.prisma.recoveryTemplateSelection.findMany({ where: { merchantId } }),
      this.prisma.recoveryTemplateVersion.findMany({ where: { merchantId }, orderBy: { revision: "desc" } }),
    ], { isolationLevel: "RepeatableRead" });
    return { selections, versions };
  }

  async selectApproved(selection: RecoveryTemplateSelection, version: RecoveryTemplateVersion | null) {
    const { merchantId, step, channel, activeRevision, candidateRevision, revision } = selection;
    if (channel !== "whatsapp") return false;
    const updated = await this.prisma.recoveryTemplateSelection.updateMany({
      where: {
        merchantId, step, channel, revision, activeRevision, candidateRevision,
        ...(version ? { merchant: { recoveryTemplateVersions: { some: {
          id: version.id, merchantId, step, channel, revision: version.revision, status: "approved",
          contentSid: version.contentSid, wabaId: version.wabaId,
        } } } } : {}),
      },
      data: {
        activeRevision: version?.revision ?? null,
        // Keep monitoring a displaced current revision for reactivation.
        ...(activeRevision === revision ? { candidateRevision: revision } : {}),
      },
    });
    return updated.count === 1;
  }

  async stepRevisions(merchantId: string, step: number) {
    const rows = await this.prisma.recoveryTemplateSelection.findMany({
      where: { merchantId, step }, select: { channel: true, revision: true },
    });
    return {
      email: rows.find(row => row.channel === "email")?.revision ?? 0,
      whatsapp: rows.find(row => row.channel === "whatsapp")?.revision ?? 0,
    };
  }

  saveStep(merchantId: string, authorId: string, edit: RecoveryStepEdit, wabaId: string | null) {
    return this.insertVersion(merchantId, authorId, edit, wabaId);
  }

  async restoreStep(merchantId: string, authorId: string, source: RecoveryTemplateVersion, expectedRevision: number, checkedAt: Date) {
    if (source.merchantId !== merchantId || (source.channel !== "email" && source.channel !== "whatsapp")) {
      throw new BadRequestException("approved_version_not_found");
    }
    return this.insertVersion(merchantId, authorId, {
      expectedRevision, step: source.step, channel: source.channel, subject: source.subject ?? undefined, body: source.body,
      tone: source.tone as RecoveryStepEdit["tone"], customTone: source.customTone ?? undefined,
    }, source.wabaId, { source, checkedAt });
  }

  private async insertVersion(merchantId: string, authorId: string, edit: RecoveryStepEdit, wabaId: string | null,
    restore?: { source: RecoveryTemplateVersion; checkedAt: Date }) {
    const { step, channel, expectedRevision } = edit;
    if (![0, 1, 2].includes(step)) throw new BadRequestException("invalid_recovery_step");
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0 || expectedRevision >= 2_147_483_647) {
      throw new BadRequestException("invalid_template_revision");
    }
    const style = validateRecoveryTone(edit);
    const { body, subject = null } = validateRecoveryChannel(channel, edit);
    const prepared = channel === "whatsapp" ? prepareSalesWhatsApp("cart_recovery", body) : null;
    const scope = { merchantId, step, channel };
    const revision = expectedRevision + 1;
    const conflict = () => new ConflictException("template_revision_conflict");
    try {
      return await this.prisma.$transaction(async tx => {
        if (restore && prepared) {
          const { source } = restore;
          const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM recovery_template_versions
            WHERE id = ${source.id} AND merchant_id = ${merchantId} AND step = ${step} AND channel = 'whatsapp'
              AND status = 'approved' AND content_sid = ${source.contentSid} AND waba_id = ${wabaId}
              AND language = 'pt_BR' AND meta_body = ${prepared.metaBody} AND body = ${body} FOR SHARE`;
          if (locked.length !== 1) throw new ConflictException("previous_template_not_approved");
        }
        const version = await tx.recoveryTemplateVersion.create({ data: {
          ...scope, revision, authorId, ...style, body, subject,
          variableMap: prepared?.variableMap ?? {}, metaBody: prepared?.metaBody ?? null,
          language: prepared ? "pt_BR" : null,
          contentHash: createHash("sha256").update(JSON.stringify([channel, subject, body])).digest("hex"),
          wabaId: prepared ? wabaId : null, status: prepared ? (wabaId ? "draft" : "waiting_connection") : "active",
          nextCheckAt: prepared ? new Date() : null,
          ...(restore && prepared ? {
            contentSid: restore.source.contentSid, status: "approved", lastCheckedAt: restore.checkedAt,
          } : {}),
        } });
        // Both the unique version and the expected selection must agree. A lost
        // race rolls back all writes, including an initial edit of an empty step.
        const selection = prepared && !restore ? { revision, candidateRevision: revision } :
          { revision, activeRevision: revision, candidateRevision: null };
        if (expectedRevision === 0) {
          await tx.recoveryTemplateSelection.create({ data: { ...scope, ...selection } });
        } else {
          const updated = await tx.recoveryTemplateSelection.updateMany({
            where: { ...scope, revision: expectedRevision }, data: selection,
          });
          if (updated.count !== 1) throw conflict();
        }
        return version;
      });
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "P2002") throw conflict();
      throw error;
    }
  }

  stepVersion(merchantId: string, id: string) {
    return this.prisma.recoveryTemplateVersion.findFirst({ where: { merchantId, id } });
  }

  dueSteps(now: Date, target?: TemplateTarget) {
    return this.prisma.recoveryTemplateVersion.findMany({
      where: { ...(target ? { id: target.sourceId, merchantId: target.merchantId } : {}), channel: "whatsapp", nextCheckAt: { lte: now }, OR: [
        { candidateFor: { some: {} } }, { activeFor: { some: {} } },
        // Finish reconciling already submitted revisions even after a later edit.
        { status: { in: ["submitted", "submitting", "submission_unknown"] } },
      ] },
      orderBy: [{ nextCheckAt: "asc" }, { id: "asc" }], take: 50,
    });
  }

  async ensure(merchantId: string, type = "cart_recovery"): Promise<void> {
    const defaults = salesDefaults(type);
    const prepared = prepareSalesWhatsApp(type, defaults.whatsapp.body);
    await this.prisma.$transaction(async (tx: any) => {
      for (const channel of ["email", "whatsapp"] as const) {
        await tx.postSaleMessageTemplate.createMany({
          skipDuplicates: true,
          data: {
            merchantId, type, channel, name: buildCatalog()[salesTemplateType(type)].label,
            ...(type.startsWith("cashback_") ? { isActive: false } : {}),
            body: defaults[channel].body,
            subject: channel === "email" ? defaults.email.subject : null,
            ...(channel === "whatsapp" && type === "buyer_whatsapp_link_otp" ? { metaNextCheckAt: null } : {}),
            ...(channel === "whatsapp" ? { metaCategory: prepared.category, metaLanguage: "pt_BR", metaTemplateBody: prepared.metaBody, metaVariableMap: prepared.variableMap } : {}),
          },
        });
      }
    });
  }

  async read(merchantId: string, type = "cart_recovery") {
    const rows = await (this.prisma as any).postSaleMessageTemplate.findMany({ where: { merchantId, type: salesTemplateType(type) } }) as RecoveryLifecycleRecord[];
    const email = rows.find(r => r.channel === "email");
    const whatsapp = rows.find(r => r.channel === "whatsapp");
    if (!email || !whatsapp) throw new Error("recovery_templates_not_initialized");
    return { email, whatsapp };
  }

  async save(merchantId: string, input: RecoveryTemplateEdit, type = "cart_recovery"): Promise<void> {
    await this.prisma.$transaction(async (tx: any) => {
      const where = { merchantId, type, channel: "whatsapp", metaRevision: input.whatsapp.revision };
      const current = await tx.postSaleMessageTemplate.findFirst({ where }) as RecoveryLifecycleRecord | null;
      if (!current) throw new ConflictException("template_revision_conflict");
      if (current.metaStatus === "submitting") throw new ConflictException("template_submission_in_progress");
      const changed = current.body !== input.whatsapp.body;
      const prepared = prepareSalesWhatsApp(type, input.whatsapp.body);
      const history = [...(current.metaApprovedVersions ?? [])];
      if (changed && current.metaStatus === "approved" && current.twilioContentSid && current.metaWabaId && current.metaTemplateBody && current.metaVariableMap
          && !history.some(v => v.revision === current.metaRevision)) {
        history.push({ revision: current.metaRevision, body: approvedBody(current), metaTemplateBody: current.metaTemplateBody,
          metaVariableMap: current.metaVariableMap, metaCategory: current.metaCategory ?? prepared.category,
          metaLanguage: current.metaLanguage ?? "pt_BR", contentSid: current.twilioContentSid, wabaId: current.metaWabaId });
      }
      const result = await tx.postSaleMessageTemplate.updateMany({ where: { ...where, metaStatus: current.metaStatus }, data: changed ? {
        body: input.whatsapp.body, metaTemplateBody: prepared.metaBody, metaVariableMap: prepared.variableMap,
        metaCategory: prepared.category, metaLanguage: "pt_BR", metaRevision: { increment: 1 },
        metaStatus: "draft", twilioContentSid: null, metaWabaId: null, metaApprovedVersions: history, metaRejectionReason: null,
        metaLastCheckedAt: null, metaClaimToken: null, metaNextCheckAt: new Date(), updatedAt: new Date(),
      } : { metaRevision: { increment: 1 }, updatedAt: new Date() } });
      if (result.count !== 1) throw new ConflictException("template_revision_conflict");
      await tx.postSaleMessageTemplate.update({
        where: { merchantId_type_channel: { merchantId, type, channel: "email" } },
        data: { body: input.email.body, subject: input.email.subject },
      });
    });
  }

  async due(now: Date, target?: TemplateTarget): Promise<RecoveryLifecycleRecord[]> {
    const connections = await this.prisma.whatsAppChannelConfig.findMany({
      where: { ...(target ? { merchantId: target.merchantId } : {}), enabled: true, status: "ACTIVE", provider: "META_CLOUD" }, select: { merchantId: true },
    });
    // Expired submissions must be closed as unknown even after disconnection.
    // The lifecycle handles that state locally before any provider operation.
    return (this.prisma as any).postSaleMessageTemplate.findMany({
      where: {
        ...(target ? { id: target.sourceId, merchantId: target.merchantId } : {}),
        OR: [{ merchantId: { in: connections.map(c => c.merchantId) } }, { metaStatus: "submitting" }],
        type: { in: [...WHATSAPP_TEMPLATE_TYPES] }, channel: "whatsapp", isActive: true, metaNextCheckAt: { lte: now },
      },
      orderBy: [{ metaNextCheckAt: "asc" }, { id: "asc" }], take: 50,
    });
  }

  async claim(record: RecoveryLifecycleRecord, now: Date, submitting: boolean): Promise<boolean> {
    const token = randomUUID();
    const version = record.stepVersion;
    if (version) {
      const result = await this.prisma.recoveryTemplateVersion.updateMany({
        where: {
          id: version.id, merchantId: version.merchantId, step: version.step, channel: "whatsapp",
          revision: version.revision, status: version.status, wabaId: version.wabaId,
          contentSid: version.contentSid, claimToken: version.claimToken, nextCheckAt: version.nextCheckAt,
          ...(submitting ? { candidateFor: { some: {} } } : {}),
        },
        data: { claimToken: token, nextCheckAt: new Date(now.getTime() + 5 * 60_000), ...(submitting ? { status: "submitting" } : {}) },
      });
      if (result.count === 1) record.metaClaimToken = token;
      return result.count === 1;
    }
    const prepared = submitting ? prepareSalesWhatsApp(record.type, record.body) : null;
    const result = await (this.prisma as any).postSaleMessageTemplate.updateMany({
      where: { id: record.id, merchantId: record.merchantId, metaRevision: record.metaRevision, metaStatus: record.metaStatus, metaNextCheckAt: record.metaNextCheckAt },
      data: { metaClaimToken: token, metaNextCheckAt: new Date(now.getTime() + 5 * 60_000), ...(prepared ? { metaStatus: "submitting", metaTemplateBody: prepared.metaBody, metaVariableMap: prepared.variableMap, metaCategory: prepared.category, metaLanguage: "pt_BR" } : {}) },
    });
    if (result.count === 1) record.metaClaimToken = token;
    return result.count === 1;
  }

  async complete(record: RecoveryLifecycleRecord, patch: { status: string; wabaId?: string; contentSid?: string | null; reason?: string | null; checkedAt?: Date; nextCheckAt: Date | null }, submitting: boolean): Promise<void> {
    if (record.stepVersion) {
      const version = record.stepVersion;
      const claimToken = record.metaClaimToken;
      if (!claimToken) return;
      const scope = { merchantId: version.merchantId, step: version.step, channel: "whatsapp" };
      const revision = version.revision;
      const sid = patch.contentSid ?? version.contentSid;
      const approved = patch.status === "approved" && !!patch.checkedAt;
      if (approved && (!sid || !patch.wabaId || (version.wabaId && version.wabaId !== patch.wabaId)
        || (version.contentSid && version.contentSid !== sid) || version.language !== "pt_BR"
        || prepareSalesWhatsApp("cart_recovery", version.body).metaBody !== version.metaBody)) return;
      await this.prisma.$transaction(async tx => {
        const updated = await tx.recoveryTemplateVersion.updateMany({
          where: {
            ...scope, revision, id: version.id, wabaId: version.wabaId, claimToken,
            status: submitting ? "submitting" : version.status, contentSid: version.contentSid,
            language: version.language, metaBody: version.metaBody, contentHash: version.contentHash,
          },
          data: {
            wabaId: version.wabaId ?? patch.wabaId, status: patch.status, reason: patch.reason,
            contentSid: patch.contentSid, lastCheckedAt: patch.checkedAt, nextCheckAt: patch.nextCheckAt, claimToken: null,
          },
        });
        if (updated.count !== 1) return;
        if (approved) {
          // A superseded approval belongs in history only.
          await tx.recoveryTemplateSelection.updateMany({
            where: { ...scope, revision, candidateRevision: revision },
            data: { activeRevision: revision, candidateRevision: null },
          });
        } else if (["paused", "disabled", "rejected", "submitted"].includes(patch.status)) {
          await tx.recoveryTemplateSelection.updateMany({
            where: { ...scope, activeRevision: revision }, data: { activeRevision: null },
          });
          // An invalidated current revision can recover on a later check, but
          // must not displace a newer candidate.
          await tx.recoveryTemplateSelection.updateMany({
            where: { ...scope, revision, activeRevision: null, candidateRevision: null },
            data: { candidateRevision: revision },
          });
        }
      });
      return;
    }
    await this.prisma.$transaction(async (tx: any) => {
      const result = await tx.postSaleMessageTemplate.updateMany({
        where: { id: record.id, merchantId: record.merchantId, metaRevision: record.metaRevision, metaClaimToken: record.metaClaimToken, metaStatus: submitting ? "submitting" : record.metaStatus, twilioContentSid: record.twilioContentSid },
        data: { metaWabaId: patch.wabaId, metaStatus: patch.status, twilioContentSid: patch.contentSid, metaRejectionReason: patch.reason,
          metaLastCheckedAt: patch.checkedAt, metaNextCheckAt: patch.nextCheckAt, metaClaimToken: null },
      });
      if (result.count !== 1 || patch.status === record.metaStatus || !["approved", "rejected", "paused", "disabled"].includes(patch.status)) return;
      const approved = patch.status === "approved";
      const label = buildCatalog()[salesTemplateType(record.type)].label;
      await tx.merchantNotification.create({ data: {
        id: randomUUID(), merchantId: record.merchantId, type: record.type === "cart_recovery" ? "cart_recovery_template_status" : "post_sale_template_status",
        title: approved ? `Template ${label}: versão ${record.metaRevision} aprovada` : `Template ${label}: atualização da versão ${record.metaRevision}`,
        body: approved ? `A Meta aprovou a versão ${record.metaRevision}. Consulte o estado atual no painel de templates; edições posteriores exigem nova aprovação.`
          : `A versão ${record.metaRevision} ficou indisponível para envio no WhatsApp. A campanha usa e-mail quando autorizado e disponível. Consulte o estado atual no painel de templates.`,
        metadata: { revision: record.metaRevision, status: patch.status, contentSid: patch.contentSid ?? record.twilioContentSid, emailStatus: "pending", path: record.type === "cart_recovery" ? "/cart-recovery" : "/post-sale" },
      } });
    });
  }

  async restore(record: RecoveryLifecycleRecord, version: ApprovedTemplateVersion, checkedAt: Date): Promise<void> {
    const history = [...(record.metaApprovedVersions ?? [])];
    if (record.metaStatus === "approved" && record.twilioContentSid && record.metaWabaId && record.metaTemplateBody && record.metaVariableMap && !history.some(v => v.revision === record.metaRevision)) {
      history.push({ revision: record.metaRevision, body: approvedBody(record), metaTemplateBody: record.metaTemplateBody, metaVariableMap: record.metaVariableMap, metaCategory: record.metaCategory ?? version.metaCategory, metaLanguage: record.metaLanguage ?? "pt_BR", contentSid: record.twilioContentSid, wabaId: record.metaWabaId });
    }
    const result = await (this.prisma as any).postSaleMessageTemplate.updateMany({
      where: { id: record.id, merchantId: record.merchantId, metaRevision: record.metaRevision, metaStatus: record.metaStatus, metaClaimToken: record.metaClaimToken ?? null },
      data: { body: version.body, metaTemplateBody: version.metaTemplateBody, metaVariableMap: version.metaVariableMap,
        metaCategory: version.metaCategory, metaLanguage: version.metaLanguage, twilioContentSid: version.contentSid,
        metaWabaId: version.wabaId, metaApprovedVersions: history, metaStatus: "approved", metaRevision: { increment: 1 },
        metaRejectionReason: null, metaLastCheckedAt: checkedAt, metaNextCheckAt: checkedAt, metaClaimToken: null },
    });
    if (result.count !== 1) throw new ConflictException("template_revision_conflict");
  }

  async seedMerchantPage(afterId?: string, target?: TemplateTarget): Promise<string | undefined> {
    const merchants = await this.prisma.merchant.findMany({ where: {
      ...(target ? { id: target.merchantId } : afterId ? { id: { gt: afterId } } : {}),
      whatsappChannelConfig: { is: { ...(target ? { id: target.sourceId } : {}), enabled: true, status: "ACTIVE", provider: "META_CLOUD" } },
    }, orderBy: { id: "asc" }, take: 5, select: { id: true } });
    for (const merchant of merchants) {
      for (const type of WHATSAPP_TEMPLATE_TYPES) await this.ensure(merchant.id, type);
    }
    return merchants.length === 5 ? merchants.at(-1)?.id : undefined;
  }
}

function approvedBody(record: RecoveryLifecycleRecord): string {
  return (record.metaTemplateBody ?? record.body).replace(/\{\{(\d+)\}\}/g, (token, position: string) =>
    record.metaVariableMap?.[position] ? `{{${record.metaVariableMap[position]}}}` : token);
}
