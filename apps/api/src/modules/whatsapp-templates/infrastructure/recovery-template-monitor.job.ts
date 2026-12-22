import type { PrismaClient } from "@prisma/client";
import { PRISMA_CLIENT } from "../../../shared/persistence/persistence.module.js";
import { RecoveryWorker } from "../../../shared/recovery/recovery-queue.js";
import { Inject, Injectable, Logger, type OnModuleInit, type OnModuleDestroy } from "@nestjs/common";
import { RECOVERY_TEMPLATE_LIFECYCLE_REPOSITORY, type RecoveryLifecycleRepository } from "../domain/ports/recovery-template-lifecycle.port.js";
import { RecoveryTemplateLifecycleUseCase } from "../application/use-cases/recovery-template-lifecycle.use-case.js";

@Injectable()
export class RecoveryTemplateMonitorJob implements OnModuleInit, OnModuleDestroy {
  private readonly workers: RecoveryWorker[];
  private running = false;
  private cursor?: string;
  private readonly logger = new Logger(RecoveryTemplateMonitorJob.name);
  constructor(
    @Inject(RECOVERY_TEMPLATE_LIFECYCLE_REPOSITORY) private readonly repo: RecoveryLifecycleRepository,
    private readonly lifecycle: RecoveryTemplateLifecycleUseCase,
    @Inject(PRISMA_CLIENT) db?: PrismaClient,
  ) {
    this.workers = db ? [
      new RecoveryWorker(db, "seed", async task => { await this.repo.seedMerchantPage(undefined, task); }, 1),
      ...(["shared", "version"] as const).map(kind =>
        new RecoveryWorker(db, kind, task => this.lifecycle.processDue(undefined, { ...task, kind }))),
    ] : [];
  }

  onModuleInit() { this.start(); }

  start(dedicated = false) {
    if (!this.workers.length) throw new Error("recovery_template_queue_missing");
    for (const worker of this.workers) worker.start(60_000, dedicated);
  }

  async onModuleDestroy() { await Promise.all(this.workers.map(worker => worker.stop())); }
  async runScheduled() { await Promise.all(this.workers.map(worker => worker.run())); }

  async runOnce() {
    if (this.running) return;
    this.running = true;
    try {
      try { this.cursor = await this.repo.seedMerchantPage(this.cursor); }
      catch (error) { this.logger.warn(`Recovery template seeding failed (${safeErrorSummary(error)}); approval polling will continue`); }
      await this.lifecycle.processDue();
    } catch { this.logger.warn("Recovery template monitor failed; next cycle will resume persisted work"); }
    finally { this.running = false; }
  }
}

function safeErrorSummary(error: unknown): string {
  if (error instanceof Error) {
    const candidate = error as Error & { code?: unknown };
    const code = typeof candidate.code === "string" ? `${candidate.code}: ` : "";
    return `${code}${error.message}`.replace(/[\r\n]+/g, " ").slice(0, 240);
  }
  return typeof error;
}
