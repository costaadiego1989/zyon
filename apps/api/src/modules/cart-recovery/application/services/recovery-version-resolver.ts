import { Inject, Injectable } from "@nestjs/common";
import type { RecoveryTemplateVersion } from "@prisma/client";
import { stepRecord } from "../../../whatsapp-templates/application/use-cases/recovery-template-lifecycle.use-case.js";
import { prepareRecoveryWhatsApp, validateRecoveryChannel } from "../../../whatsapp-templates/domain/recovery-template-content.js";
import { RECOVERY_TEMPLATE_LIFECYCLE_REPOSITORY, type RecoveryLifecycleRepository } from "../../../whatsapp-templates/domain/ports/recovery-template-lifecycle.port.js";
import { TEMPLATE_SUBMISSION_PORT, type TemplateSubmissionPort } from "../../../whatsapp-templates/domain/ports/template-submission.port.js";
import { WHATSAPP_TEMPLATE_REPOSITORY, type WhatsAppTemplateRecord, type WhatsAppTemplateRepositoryPort } from "../../../whatsapp-templates/domain/ports/whatsapp-template-repository.port.js";
import { isApprovedSalesTemplateIdentity } from "../../../whatsapp-templates/domain/services/recovery-whatsapp-policy.js";

export interface RecoveryResolution {
  visualName?: string;
  cartFlows?: import("../../../whatsapp-templates/domain/recovery-cart-flow.js").RecoveryFlowModel[];
  source: "step" | "legacy" | "none";
  template: WhatsAppTemplateRecord | null;
  reason?: string;
  allowEmail: boolean;
}

function unavailable(reason: string, allowEmail = false): RecoveryResolution {
  return { source: "none", template: null, reason, allowEmail };
}

export function validRecoveryContent(template: WhatsAppTemplateRecord): boolean {
  try {
    const { body } = validateRecoveryChannel(template.channel, template);
    if (template.channel === "email") return true;
    const prepared = prepareRecoveryWhatsApp(body);
    const map = template.metaVariableMap;
    return template.metaLanguage === "pt_BR" && template.metaCategory === "MARKETING"
      && prepared.metaBody === template.metaTemplateBody && !!map
      && Object.keys(prepared.variableMap).length === Object.keys(map).length
      && Object.entries(prepared.variableMap).every(([key, name]) => map[key] === name);
  } catch { return false; }
}

@Injectable()
export class RecoveryVersionResolver {
  constructor(
    @Inject(RECOVERY_TEMPLATE_LIFECYCLE_REPOSITORY) private readonly repo: RecoveryLifecycleRepository,
    @Inject(WHATSAPP_TEMPLATE_REPOSITORY) private readonly templates: WhatsAppTemplateRepositoryPort,
    @Inject(TEMPLATE_SUBMISSION_PORT) private readonly submission: TemplateSubmissionPort,
  ) {}

  /** Local re-read after the remote check. Never choose a different revision in the adapter. */
  async currentWhatsApp(merchantId: string, step: number, source: "legacy" | "step") {
    if (!this.repo.steps) return null;
    const { selections, versions } = await this.repo.steps.stepHistory(merchantId);
    const selection = selections.find(s => s.merchantId === merchantId && s.step === step && s.channel === "whatsapp");
    if (source === "legacy") {
      if (selection?.activeRevision) return null;
      return this.templates.findByMerchantAndType(merchantId, "cart_recovery", "whatsapp");
    }
    const active = versions.find(v => v.merchantId === merchantId && v.step === step &&
      v.channel === "whatsapp" && v.revision === selection?.activeRevision);
    return active ? stepRecord(active) : null;
  }

  async resolve(merchantId: string, step: number, channel: "whatsapp" | "email", wabaId?: string): Promise<RecoveryResolution> {
    if (![0, 1, 2].includes(step)) return unavailable("invalid_recovery_step");
    if (!this.repo.steps) return unavailable("recovery_steps_unavailable");
    const { selections, versions } = await this.repo.steps.stepHistory(merchantId);
    const sameScope = (v: Pick<RecoveryTemplateVersion, "merchantId" | "step" | "channel">) =>
      v.merchantId === merchantId && v.step === step && v.channel === channel;
    const selection = selections.find(sameScope);
    const history = versions.filter(sameScope);
    const active = history.find(v => v.revision === selection?.activeRevision);
    if (channel === "email") {
      const template = active && stepRecord(active);
      if (selection) return template && active?.status === "active" && validRecoveryContent(template)
        ? { source: "step", template, allowEmail: true } : unavailable("email_template_unavailable");
      const legacy = await this.templates.findByMerchantAndType(merchantId, "cart_recovery", channel);
      if (!legacy) return unavailable("email_template_missing", true);
      if (!legacy.isActive) return unavailable("email_template_disabled");
      return legacy.merchantId === merchantId && legacy.type === "cart_recovery" && legacy.channel === channel && validRecoveryContent(legacy)
        ? { source: "legacy", template: legacy, allowEmail: true } : unavailable("email_template_unavailable");
    }
    if (!wabaId) return unavailable("meta_connection_unavailable", true);

    let visualName: string | undefined;
    let cartFlows: RecoveryResolution["cartFlows"];
    const approved = async (template: WhatsAppTemplateRecord | null) => {
      if (!isApprovedSalesTemplateIdentity(template, merchantId, "cart_recovery", wabaId) || !validRecoveryContent(template)) return false;
      const fresh = await this.submission.syncStatus(merchantId, template.twilioContentSid, {
        fresh: true, wabaId, recoveryLinkSlot: Object.keys(template.metaVariableMap ?? {}).find(k => template.metaVariableMap?.[k] === "link"), language: template.metaLanguage!, category: template.metaCategory!, body: template.metaTemplateBody!,
      }).catch(() => null);
      visualName = fresh?.visualName;
      cartFlows = fresh?.cartFlows;
      return fresh?.status === "approved" && fresh.contentSid === template.twilioContentSid;
    };
    if (selection) {
      const candidates = history.filter(v => v.revision <= selection.revision &&
        v.revision !== selection.candidateRevision && v.status === "approved" && v.wabaId === wabaId);
      candidates.sort((a, b) => Number(b === active) - Number(a === active) || b.revision - a.revision);
      for (const version of candidates) {
        const template = stepRecord(version);
        if (!await approved(template)) continue;
        if (version !== active && !await this.repo.steps.selectApproved(selection, version)) {
          return unavailable("template_revision_changed");
        }
        return { ...(cartFlows?.length ? {cartFlows} : {}), ...(visualName ? { visualName } : {}), source: "step", template, allowEmail: true };
      }
    }
    const legacy = await this.templates.findByMerchantAndType(merchantId, "cart_recovery", channel);
    if (await approved(legacy)) {
      if (selection && active && !await this.repo.steps.selectApproved(selection, null)) return unavailable("template_revision_changed");
      return { ...(cartFlows?.length ? {cartFlows} : {}), ...(visualName ? { visualName } : {}), source: "legacy", template: legacy, allowEmail: true };
    }
    return unavailable("approved_template_unavailable", true);
  }
}
