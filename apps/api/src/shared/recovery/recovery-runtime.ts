import { RecoveryScannerJob } from "../../modules/cart-recovery/infrastructure/jobs/recovery-scanner.job.js";
import { RecoveryFollowUpJob } from "../../modules/cart-recovery/infrastructure/jobs/recovery-follow-up.job.js";
import { WhatsAppIdleJob } from "../../modules/whatsapp-channel/application/services/whatsapp-idle.job.js";
import { RecoveryTemplateMonitorJob } from "../../modules/whatsapp-templates/infrastructure/recovery-template-monitor.job.js";
import type { INestApplication } from "@nestjs/common";

export function startRecoveryJobs(app: Pick<INestApplication, "get">) {
  const jobs = [
    app.get(RecoveryScannerJob, { strict: false }),
    app.get(RecoveryFollowUpJob, { strict: false }),
    app.get(WhatsAppIdleJob, { strict: false }),
    app.get(RecoveryTemplateMonitorJob, { strict: false }),
  ];
  for (const job of jobs) job.start(true);
  return async () => { await Promise.all(jobs.map(job => job.onModuleDestroy())); };
}
