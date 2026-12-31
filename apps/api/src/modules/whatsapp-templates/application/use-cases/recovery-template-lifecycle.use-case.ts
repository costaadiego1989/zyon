import { isAuthenticationTemplateType } from "../../domain/catalog/template-types.js";
import { prepareSalesWhatsApp, salesDefaults, salesTemplateType, validateSalesEdit } from "../../domain/sales-template-content.js";
import { BadRequestException, ConflictException, Inject, Injectable, Logger } from "@nestjs/common";
import { createHash } from "node:crypto";
import { RECOVERY_TEMPLATE_LIFECYCLE_REPOSITORY, type RecoveryLifecycleRepository, type TemplateTarget, type RecoveryTemplateInitializer, type RecoveryLifecycleRecord, type RecoveryStepEdit, type RecoveryStepRestore } from "../../domain/ports/recovery-template-lifecycle.port.js";
import { TEMPLATE_SUBMISSION_PORT, type TemplateSubmissionPort } from "../../domain/ports/template-submission.port.js";
import { WHATSAPP_CONFIG_REPOSITORY, type WhatsAppConfigRepository } from "../../../whatsapp-channel/domain/ports/whatsapp-config-repository.port.js";
import { connectedMetaCloudRecoveryCredentials, isApprovedSalesTemplate } from "../../domain/services/recovery-whatsapp-policy.js";

import type { RecoveryTemplateVersion } from "@prisma/client";

export function publicRecoveryVersion(version: RecoveryTemplateVersion) {
  const { id, step, channel, revision, tone, customTone, body, subject, status, reason, createdAt } = version;
  return { id, step, channel, revision, tone, customTone, body, subject, status, reason, createdAt };
}

export function stepRecord(version: RecoveryTemplateVersion): RecoveryLifecycleRecord {
  return {
    stepVersion: version, id: version.id, merchantId: version.merchantId, type: "cart_recovery", name: "cart_recovery",
    channel: version.channel, body: version.body, subject: version.subject, isActive: true,
    metaCategory: "MARKETING", metaLanguage: version.language, metaTemplateBody: version.metaBody,
    metaVariableMap: version.variableMap as Record<string, string>,
    twilioContentSid: version.contentSid, metaStatus: version.status, metaRejectionReason: version.reason,
    metaWabaId: version.wabaId, metaRevision: version.revision, metaNextCheckAt: version.nextCheckAt,
    metaLastCheckedAt: version.lastCheckedAt, metaClaimToken: version.claimToken,
    createdAt: version.createdAt, updatedAt: version.createdAt,
  };
}

@Injectable()
export class RecoveryTemplateLifecycleUseCase implements RecoveryTemplateInitializer {
  constructor(
    @Inject(RECOVERY_TEMPLATE_LIFECYCLE_REPOSITORY) private readonly repo: RecoveryLifecycleRepository,
    @Inject(TEMPLATE_SUBMISSION_PORT) private readonly submission: TemplateSubmissionPort,
    @Inject(WHATSAPP_CONFIG_REPOSITORY) private readonly configs: WhatsAppConfigRepository,
  ) {}

  async ensure(merchantId: string, type = "cart_recovery") { await this.repo.ensure(merchantId, salesTemplateType(type)); }

  async get(merchantId: string, type = "cart_recovery") {
    await this.ensure(merchantId, type);
    const { email, whatsapp } = await this.repo.read(merchantId, type);
    const config = await this.configs.findByMerchantId(merchantId).catch(() => null);
    const connection = connectedMetaCloudRecoveryCredentials(config, merchantId);
    const connected = !!connection;
    const steps = type === "cart_recovery" && this.repo.steps
      ? await this.readSteps(merchantId, connection?.wabaId) : undefined;
    const status = !connected && ["draft", "waiting_connection"].includes(whatsapp.metaStatus ?? "draft") ? "waiting_connection" : whatsapp.metaStatus ?? "draft";
    return {
      email: { subject: email.subject ?? "", body: email.body },
      suggested: salesDefaults(type),
      ...(steps ? { steps } : {}),
      whatsapp: { body: whatsapp.body, revision: whatsapp.metaRevision, status, rejectionReason: whatsapp.metaRejectionReason, approvedVersions: (whatsapp.metaApprovedVersions ?? []).map(v => ({ revision: v.revision, body: v.body })) },
      whatsappConnected: connected,
      effectiveChannel: isApprovedSalesTemplate(whatsapp, merchantId, type, connection?.wabaId ?? "") && connected ? "whatsapp_template" as const : "email" as const,
    };
  }

  private async readSteps(merchantId: string, wabaId?: string) {
    const { selections, versions } = await this.repo.steps!.stepHistory(merchantId);
    const read = (step: number, channel: "email" | "whatsapp") => {
      const selection = selections.find(s => s.step === step && s.channel === channel);
      const history = versions.filter(v => v.step === step && v.channel === channel).map(version => {
        const view = publicRecoveryVersion(version);
        if (channel === "whatsapp" && version.wabaId && version.wabaId !== wabaId) {
          view.status = wabaId ? "disabled" : "waiting_connection";
          view.reason = wabaId ? "template_account_mismatch" : null;
        }
        return view;
      });
      const active = history.find(v => v.revision === selection?.activeRevision &&
        v.status === (channel === "whatsapp" ? "approved" : "active")) ?? null;
      const candidate = history.find(v => v.revision === selection?.candidateRevision) ?? null;
      return { revision: selection?.revision ?? 0, source: active ? "step" : "legacy", active, candidate, history };
    };
    return [0, 1, 2].map(step => ({ step, email: read(step, "email"), whatsapp: read(step, "whatsapp") }));
  }

  async save(merchantId: string, value: unknown, type = "cart_recovery") {
    const input = validateSalesEdit(type, value);
    await this.ensure(merchantId, type);
    await this.repo.save(merchantId, input, type);
    return this.get(merchantId, type);
  }

  async record(merchantId: string, type: string, channel: string) {
    if (channel !== "email" && channel !== "whatsapp") throw new BadRequestException("invalid_template_channel");
    await this.ensure(merchantId, type);
    return (await this.repo.read(merchantId, type))[channel];
  }

  stepRevisions(merchantId: string, step: number) {
    if (!this.repo.steps) throw new Error("recovery_steps_unavailable");
    return this.repo.steps.stepRevisions(merchantId, step);
  }

  async saveStep(merchantId: string, authorId: string, edit: RecoveryStepEdit) {
    if (!this.repo.steps) throw new Error("recovery_steps_unavailable");
    const config = edit.channel === "whatsapp" ? await this.configs.findByMerchantId(merchantId) : null;
    const connection = connectedMetaCloudRecoveryCredentials(config, merchantId);
    const version = await this.repo.steps.saveStep(merchantId, authorId, edit, connection?.wabaId ?? null);
    if (version.channel === "email" || !connection) return version;
    await this.processRows([stepRecord(version)]);
    return await this.repo.steps.stepVersion(merchantId, version.id) ?? version;
  }

  async saveChannel(merchantId: string, type: string, channel: string, input: { body: string; subject?: string; revision?: number }) {
    await this.record(merchantId, type, channel);
    const pair = await this.repo.read(merchantId, type);
    if (input.revision !== pair.whatsapp.metaRevision) throw new ConflictException("template_revision_conflict");
    await this.save(merchantId, { email: { subject: channel === "email" ? input.subject : pair.email.subject,
      body: channel === "email" ? input.body : pair.email.body },
      whatsapp: { body: channel === "whatsapp" ? input.body : pair.whatsapp.body, revision: input.revision } }, type);
    const result = await this.record(merchantId, type, channel);
    return { ...result, metaRevision: (await this.repo.read(merchantId, type)).whatsapp.metaRevision };
  }

  async restoreStep(merchantId: string, authorId: string, input: RecoveryStepRestore) {
    const steps = this.repo.steps;
    if (!steps) throw new Error("recovery_steps_unavailable");
    if (!input.versionId || typeof input.versionId !== "string") throw new BadRequestException("approved_version_not_found");
    const source = await steps.stepVersion(merchantId, input.versionId);
    if (!source || source.step !== input.step || source.channel !== input.channel || source.merchantId !== merchantId) {
      throw new BadRequestException("approved_version_not_found");
    }
    const revisions = await steps.stepRevisions(merchantId, input.step);
    if (input.expectedRevision !== revisions[input.channel]) throw new ConflictException("template_revision_conflict");
    if (input.channel === "whatsapp") {
      if (source.status !== "approved" || !source.contentSid || !source.metaBody || source.language !== "pt_BR") {
        throw new BadRequestException("previous_template_not_approved");
      }
      if (!source.wabaId || !await this.currentAccount(merchantId, source.wabaId)) {
        throw new BadRequestException("template_account_mismatch");
      }
      const status = await this.submission.syncStatus(merchantId, source.contentSid, {
        wabaId: source.wabaId, fresh: true, language: source.language, body: source.metaBody, category: "MARKETING",
      });
      if (status.status !== "approved" || status.contentSid !== source.contentSid) {
        throw new BadRequestException("previous_template_not_approved");
      }
      if (!await this.currentAccount(merchantId, source.wabaId)) throw new ConflictException("template_connection_changed");
    }
    return steps.restoreStep(merchantId, authorId, source, input.expectedRevision, new Date());
  }

  async restore(merchantId: string, type: string, revision: number, expectedRevision: number) {
    const current = await this.record(merchantId, type, "whatsapp");
    if (current.metaRevision !== expectedRevision || current.metaStatus === "submitting" || current.metaClaimToken) throw new ConflictException("template_revision_conflict");
    const version = current.metaApprovedVersions?.find(v => v.revision === revision);
    if (!version || !this.repo.restore) throw new BadRequestException("approved_version_not_found");
    if (isAuthenticationTemplateType(type) && version.metaCategory !== "AUTHENTICATION") throw new BadRequestException("authentication_template_required");
    const config = await this.configs.findByMerchantId(merchantId);
    const connection = connectedMetaCloudRecoveryCredentials(config, merchantId);
    if (!connection || connection.wabaId !== version.wabaId) throw new BadRequestException("template_account_mismatch");
    const status = await this.submission.syncStatus(merchantId, version.contentSid, { language: version.metaLanguage, body: version.metaTemplateBody, category: version.metaCategory, ...(type === "buyer_whatsapp_link_otp" ? { authenticationExpirationMinutes: 5 as const } : {}) });
    if (status.status !== "approved" || status.contentSid !== version.contentSid) throw new BadRequestException("previous_template_not_approved");
    const latest = connectedMetaCloudRecoveryCredentials(await this.configs.findByMerchantId(merchantId), merchantId);
    if (!latest || latest.wabaId !== connection.wabaId) throw new ConflictException("template_connection_changed");
    await this.repo.restore(current, version, new Date());
    return this.get(merchantId, type);
  }

  async submit(merchantId: string, type: string) {
    const row = await this.record(merchantId, type, "whatsapp");
    // A held unknown submission is reconciled, never blindly resubmitted.
    if (row.metaStatus === "submitting" || row.metaClaimToken) return row;
    await this.processRows([row]);
    return this.record(merchantId, type, "whatsapp");
  }

  async processDue(at?: Date, target?: TemplateTarget & { kind: "shared" | "version" }) {
    const now = at ?? new Date();
    const shared = target?.kind === "version" ? [] : await this.repo.due(now, target);
    const steps = target?.kind !== "shared" && this.repo.steps ? await this.repo.steps.dueSteps(now, target) : [];
    const rows = [...shared, ...steps.map(stepRecord)];
    rows.sort((a, b) => (a.metaNextCheckAt?.getTime() ?? 0) - (b.metaNextCheckAt?.getTime() ?? 0));
    await this.processRows(rows, at);
  }

  private async currentAccount(merchantId: string, wabaId: string) {
    const config = await this.configs.findByMerchantId(merchantId).catch(() => null);
    return connectedMetaCloudRecoveryCredentials(config, merchantId)?.wabaId === wabaId;
  }

  private async provisionVisual(row: RecoveryLifecycleRecord, wabaId: string, name: string, body: string) {
    if (row.type !== "cart_recovery" || !name || !this.submission.ensureRecoveryVisual) return;
    try {
      const prepared = prepareSalesWhatsApp(row.type, row.body);
      if (prepared.metaBody !== body) return;
      await this.submission.ensureRecoveryVisual(row.merchantId, wabaId, name, body, prepared.sampleVariables);
      await this.submission.ensureRecoveryFlows?.(row.merchantId, wabaId, name, body, prepared.sampleVariables);
    } catch {
      // The text registration is durable. The next lifecycle poll reconciles the companion.
      Logger.warn("recovery_visual_registration_deferred", "RecoveryTemplateLifecycleUseCase");
    }
  }

  private async processRows(rows: RecoveryLifecycleRecord[], at?: Date) {
    const clock = () => at ?? new Date();
    const started = Date.now();
    for (const row of rows) {
      if (Date.now() - started > 45_000) break;
      const now = clock();
      const creating = ["draft", "waiting_connection"].includes(row.metaStatus ?? "draft") && !row.twilioContentSid;
      if (!await this.repo.claim(row, now, creating)) continue;
      const later = new Date(now.getTime() + 60_000);
      try {
        // A process crash while creating content cannot authorize a second POST.
        if (row.metaStatus === "submitting" || row.metaStatus === "submission_unknown" && !row.twilioContentSid) {
          await this.repo.complete(row, { status: "submission_unknown", reason: "submission_acceptance_unknown", nextCheckAt: null }, false);
          continue;
        }
        const config = await this.configs.findByMerchantId(row.merchantId).catch(() => null);
        const connection = connectedMetaCloudRecoveryCredentials(config, row.merchantId);
        if (!connection) {
          await this.repo.complete(row, { status: creating ? "waiting_connection" : row.metaStatus ?? "draft", nextCheckAt: later }, creating);
          continue;
        }
        if (row.metaWabaId && row.metaWabaId !== connection.wabaId) {
          await this.repo.complete(row, { status: "disabled", reason: "template_account_mismatch", nextCheckAt: later }, creating);
          continue;
        }
        if (creating) {
          const prepared = prepareSalesWhatsApp(row.type, row.body);
          const identity = createHash("sha256").update(row.merchantId).digest("hex").slice(0, 20);
          let result = await this.submission.createAndSubmit({
            merchantId: row.merchantId,
            ...(row.stepVersion ? {
              friendlyName: `recovery_s${row.stepVersion.step}_v${row.metaRevision}_${identity}`,
              expectedWabaId: connection.wabaId,
            } : { friendlyName: `${row.type}_${identity}_v${row.metaRevision}` }),
            ...(row.type === "buyer_whatsapp_link_otp" ? { authenticationExpirationMinutes: 5 as const } : {}),
            language: "pt_BR", category: prepared.category, metaBody: prepared.metaBody, sampleVariables: prepared.sampleVariables,
          });
          if (row.stepVersion && result.status === "approved") {
            // A creation response does not echo the approved body. Read the
            // actual model before making even an immediate approval eligible.
            const sid = result.contentSid;
            const proof = sid && await this.submission.syncStatus(row.merchantId, sid, {
              wabaId: connection.wabaId, fresh: true, language: "pt_BR", category: prepared.category, body: prepared.metaBody,
            });
            result = proof && proof.contentSid === sid && await this.currentAccount(row.merchantId, connection.wabaId)
              ? proof : { status: "submission_unknown", contentSid: sid };
          }
          const uncertain = result.status === "unknown" || result.status === "submission_unknown";
          const state = uncertain ? "submission_unknown" : result.status;
          await this.repo.complete(row, {
            status: state, wabaId: connection.wabaId, contentSid: result.contentSid || null, reason: result.rejectionReason ?? null,
            checkedAt: result.status === "approved" ? clock() : undefined,
            nextCheckAt: uncertain && !result.contentSid ? null : new Date(clock().getTime() + (result.retryAfterMs ?? 60_000)),
          }, true);
          if (state === "approved" || state === "submitted") {
            await this.provisionVisual(row, connection.wabaId, result.contentSid, prepared.metaBody);
          }
        } else if (row.twilioContentSid) {
          const result = await this.submission.syncStatus(row.merchantId, row.twilioContentSid, { ...(row.stepVersion ? { wabaId: connection.wabaId, fresh: row.metaStatus !== "approved" } : {}), language: row.metaLanguage ?? "pt_BR", body: row.metaTemplateBody ?? "", category: row.metaCategory ?? undefined, ...(row.type === "buyer_whatsapp_link_otp" ? { authenticationExpirationMinutes: 5 as const } : {}) });
          const known = ["approved", "submitted", "rejected", "paused", "disabled"].includes(result.status);
          // Never apply a response for another content revision.
          const valid = known && result.contentSid === row.twilioContentSid
            && (!row.stepVersion || await this.currentAccount(row.merchantId, connection.wabaId));
          await this.repo.complete(row, {
            status: valid ? result.status : row.metaStatus ?? "draft", wabaId: valid ? connection.wabaId : undefined,
            reason: valid ? result.rejectionReason ?? null : undefined,
            checkedAt: valid ? clock() : undefined, nextCheckAt: new Date(clock().getTime() + (result.retryAfterMs ?? 60_000)),
          }, false);
          if (valid && (result.status === "approved" || result.status === "submitted")) {
            await this.provisionVisual(row, connection.wabaId, row.twilioContentSid, row.metaTemplateBody ?? "");
          }
        } else {
          await this.repo.complete(row, { status: row.metaStatus ?? "draft", nextCheckAt: null }, false);
        }
      } catch {
        // A failed save leaves the durable claim to expire. Never repeat a POST
        // just because persisting its result failed.
        await this.repo.complete(row, { status: creating ? "submission_unknown" : row.metaStatus ?? "draft", nextCheckAt: creating ? null : later }, creating).catch(() => undefined);
      }
    }
  }
}
