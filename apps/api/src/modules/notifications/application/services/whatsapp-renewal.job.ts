import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { EMAIL_SENDER_PORT, type EmailSenderPort } from "../../domain/ports/email-sender.port.js";
import { renewalEmail, renewalNotice } from "../../domain/whatsapp-renewal.js";
import { PrismaWhatsAppRenewalRepository } from "../../infrastructure/repositories/prisma-whatsapp-renewal.repository.js";

@Injectable()
export class WhatsAppRenewalJob implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setInterval>;
  private running = false;
  private readonly logger = new Logger(WhatsAppRenewalJob.name);

  constructor(private readonly repo: PrismaWhatsAppRenewalRepository,
    @Inject(EMAIL_SENDER_PORT) private readonly email: EmailSenderPort) {}

  onModuleInit() {
    if (process.env.RAILWAY_ENVIRONMENT_NAME === "sandbox") {
      void this.preview();
      return;
    }
    void this.run();
    this.timer = setInterval(() => void this.run(), 15 * 60_000);
    this.timer.unref();
  }
  onModuleDestroy() { clearInterval(this.timer); }

  private async preview() {
    try {
      const now = new Date();
      const rows = await this.repo.candidates(now, "");
      const due = rows.filter(row => renewalNotice(row.id, row.deadline, now)).length;
      this.logger.log("whatsapp_renewal_preview first_batch_due=" + due);
    } catch { this.logger.error("whatsapp_renewal_scan_failed"); }
  }

  async run(clock = () => new Date()) {
    if (this.running) return;
    this.running = true;
    try {
      let cursor = "";
      for (;;) {
        const rows = await this.repo.candidates(clock(), cursor);
        for (const row of rows) {
          const now = clock();
          const notice = renewalNotice(row.id, row.deadline, now);
          if (!notice) continue;
          try {
            const owner = await this.repo.claim(row, notice, now);
            if (!owner) continue;
            let sent = false;
            try {
              const dashboard = process.env.DASHBOARD_PUBLIC_URL || process.env.DASHBOARD_URL;
              if (!dashboard) throw new Error("whatsapp_renewal_url_missing");
              const result = await this.email.send({
                to: owner.email, requireDelivery: true, idempotencyKey: notice.id,
                ...renewalEmail(notice, owner.shop, dashboard),
              });
              sent = result.status === "sent" && !!result.messageId;
            } finally {
              await this.repo.settle(row.merchantId, notice.id, now, sent);
              if (sent) this.logger.log("whatsapp_renewal_email_accepted stage=" + notice.stage);
              else this.logger.warn("whatsapp_renewal_email_unconfirmed stage=" + notice.stage);
            }
          } catch { this.logger.warn("whatsapp_renewal_attempt_failed stage=" + notice.stage); }
        }
        if (rows.length < 100) return;
        cursor = rows[rows.length - 1]!.id;
      }
    } catch { this.logger.error("whatsapp_renewal_scan_failed"); }
    finally { this.running = false; }
  }
}
