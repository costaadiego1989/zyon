import type { TestContext } from "node:test";
import { recoveryDatabase } from "./recovery-database.js";
import { RecoveryVersionResolver } from "../application/services/recovery-version-resolver.js";
import type { WhatsAppConfigRepository } from "../../whatsapp-channel/domain/ports/whatsapp-config-repository.port.js";
import type { TemplateSubmissionPort, TemplateSubmissionStatus } from "../../whatsapp-templates/domain/ports/template-submission.port.js";
import { PrismaRecoveryTemplateLifecycleRepository } from "../../whatsapp-templates/infrastructure/repositories/prisma-recovery-template-lifecycle.repository.js";
import { PrismaWhatsAppTemplateRepository } from "../../whatsapp-templates/infrastructure/repositories/prisma-whatsapp-template.repository.js";

export async function dispatchFixture(t: TestContext) {
  const { prisma, sql } = await recoveryDatabase(t);
  const repo = new PrismaRecoveryTemplateLifecycleRepository(prisma);
  const templates = new PrismaWhatsAppTemplateRepository(prisma);
  const account = { accessToken: "local", wabaId: "123456789", phoneNumberId: "987654321" };
  const configs = { async findByMerchantId(merchantId: string) {
    return { merchantId, id: "cfg", enabled: true, status: "ACTIVE", provider: "META_CLOUD", credentials: { ...account } };
  } } as unknown as WhatsAppConfigRepository;
  const checks: Parameters<TemplateSubmissionPort["syncStatus"]>[] = [];
  const statuses = new Map<string, TemplateSubmissionStatus["status"]>();
  const meta: TemplateSubmissionPort = {
    async createAndSubmit() { throw new Error("unexpected_submission"); },
    async syncStatus(...params) {
      checks.push(params);
      return { contentSid: params[1], status: statuses.get(params[1]) ?? "approved" };
    },
  };
  const resolver = new RecoveryVersionResolver(repo, templates, meta);
  const save = async (step: number, revision: number, channel: "whatsapp" | "email" = "whatsapp", approve = true) => {
    const version = await repo.saveStep("store-a", "editor", {
      step, channel, expectedRevision: revision - 1, tone: "friendly",
      body: "Etapa " + step + " v" + revision + " para {{buyerName}} em {{link}}", subject: "Loja {{storeName}} " + step,
    }, account.wabaId);
    if (channel === "whatsapp" && approve) {
      await prisma.recoveryTemplateVersion.update({ where: { id: version.id },
        data: { status: "approved", contentSid: "step_" + step + "_v" + revision, lastCheckedAt: new Date() } });
      await prisma.recoveryTemplateSelection.updateMany({ where: { merchantId: "store-a", channel, step },
        data: { activeRevision: revision, candidateRevision: null } });
    }
    return version;
  };
  return { prisma, sql, repo, templates, meta, account, configs, checks, statuses, resolver, save };
}
