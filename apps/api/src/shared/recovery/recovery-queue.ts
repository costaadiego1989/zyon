import { randomUUID } from "node:crypto";
import { Logger } from "@nestjs/common";
import type { PrismaClient } from "@prisma/client";

export type RecoveryKind = "cart" | "qualify" | "idle" | "reminder" | "seed" | "shared" | "version";
export interface RecoveryTask {
  kind: RecoveryKind;
  merchantId: string;
  sourceId: string;
  dueAt: Date;
  lease: string;
  failures: number;
}

type Handler = (task: RecoveryTask) => Promise<void | Date>;

// These reservations cover the work of checking eligibility. An external
// effect always requires the channel's own durable authorization as well.
export class RecoveryQueue {
  constructor(private readonly db: PrismaClient) {}

  async take(kind: RecoveryKind, now = new Date(Date.now())): Promise<RecoveryTask | undefined> {
    // A full page of cancelled or moved deadlines releases its locks before
    // we try the next page. Do not wait for a timer between cleanup pages.
    for (;;) {
      const [task] = await this.db.$queryRaw<Array<RecoveryTask | { kind: null }>>`
        SELECT kind, merchant_id AS "merchantId", source_id AS "sourceId", due_at AS "dueAt", lease, failures
        FROM recovery_take(${kind}, ${now}::timestamp, ${randomUUID()})`;
      if (!task || task.kind !== null) return task;
    }
  }

  async finish(task: RecoveryTask) {
    await this.db.$executeRaw`DELETE FROM recovery_schedule
      WHERE kind=${task.kind} AND merchant_id=${task.merchantId} AND source_id=${task.sourceId} AND lease=${task.lease}`;
  }

  async renew(task: RecoveryTask) {
    await this.db.$executeRaw`UPDATE recovery_schedule SET available_at=timezone('UTC',clock_timestamp())
        + CASE WHEN kind='idle' THEN interval '30 seconds' ELSE interval '2 minutes' END
      WHERE kind=${task.kind} AND merchant_id=${task.merchantId} AND source_id=${task.sourceId} AND lease=${task.lease}`;
  }

  async defer(task: RecoveryTask, until: Date, failed = false) {
    await this.db.$queryRaw`WITH moved AS (
      UPDATE recovery_schedule SET lease=NULL, available_at=${until}::timestamp,
        failures=failures+${failed ? 1 : 0}::integer
      WHERE kind=${task.kind} AND merchant_id=${task.merchantId} AND source_id=${task.sourceId} AND lease=${task.lease}
      RETURNING kind,merchant_id,available_at
    ) SELECT recovery_wake(kind,merchant_id,available_at)::text FROM moved`;
  }
}

/** One drain per kind per process. No open transaction during a provider call. */
export class RecoveryWorker {
  private readonly logger = new Logger(RecoveryWorker.name);
  private readonly queue: RecoveryQueue;
  private interval?: ReturnType<typeof setInterval>;
  private initial?: ReturnType<typeof setTimeout>;
  private stopped = false;
  private draining?: Promise<void>;

  constructor(db: PrismaClient, private readonly kind: RecoveryKind, private readonly handler: Handler,
    private readonly concurrency = 2) {
    this.queue = new RecoveryQueue(db);
  }

  start(periodMs: number, dedicated = false) {
    if (this.interval || this.stopped || (!dedicated && process.env.RECOVERY_WORKER_MODE === "external")) return;
    const tick = () => { void this.run(); };
    this.interval = setInterval(tick, periodMs);
    if (!dedicated) this.interval.unref?.();
    this.initial = setTimeout(tick, Math.min(5_000, periodMs));
    this.initial.unref?.();
  }

  async stop() {
    this.stopped = true;
    if (this.initial) clearTimeout(this.initial);
    if (this.interval) clearInterval(this.interval);
    await this.draining;
  }

  get running() { return this.draining; }

  run(): Promise<void> {
    if (this.stopped) return Promise.resolve();
    return this.draining ??= this.drain()
      .catch(() => this.logger.error({ kind: this.kind, event: "recovery_queue_unavailable" }))
      .finally(() => { this.draining = undefined; });
  }

  private async drain() {
    const busy = new Set<Promise<void>>();
    try {
      while (!this.stopped) {
        if (busy.size >= this.concurrency) { await Promise.race(busy); continue; }
        const task = await this.queue.take(this.kind);
        if (!task) {
          if (busy.size === 0) break;
          await Promise.race(busy);
          continue;
        }
        if (this.stopped) { await this.queue.defer(task, new Date()); break; }
        const work = this.handle(task)
          .catch(() => this.logger.error({ kind: this.kind, event: "recovery_lease_write_failed" }))
          .finally(() => busy.delete(work));
        busy.add(work);
      }
    } finally { await Promise.all(busy); }
  }

  private async handle(task: RecoveryTask) {
    const renewal = setInterval(() => {
      void this.queue.renew(task).catch(() => this.logger.warn({ kind: this.kind, event: "recovery_lease_renew_failed" }));
    }, this.kind === "idle" ? 10_000 : 40_000);
    renewal.unref?.();
    try {
      const next = await this.handler(task);
      if (next) await this.queue.defer(task, next);
      else await this.queue.finish(task);
    } catch {
      // Only retry the check. A dispatch claim or a newer event supersedes the token.
      const delay = Math.min(300_000, 5_000 * 2 ** Math.min(6, task.failures));
      this.logger.warn({ kind: this.kind, event: "recovery_check_retry", delay, failures: task.failures + 1 });
      await this.queue.defer(task, new Date(Date.now() + delay), true);
    } finally { clearInterval(renewal); }
  }
}
