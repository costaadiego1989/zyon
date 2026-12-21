import { Injectable, Logger } from "@nestjs/common";
import { Prisma, type PrismaClient } from "@prisma/client";
import type { ListRecoveryAttemptsOptions, RecoveryAttemptRepositoryPort } from "../../domain/ports/recovery-attempt-repository.port.js";
import { RecoveryAttempt, type RecoveryAttemptProps, type RecoveryAttemptStatus, type RecoveryChannel, type RecoveryDeliveryMetadata } from "../../domain/entities/recovery-attempt.entity.js";
import type { RecoveryStrategy } from "../../domain/values/recovery-strategy.js";
import type { AbandonmentReason } from "../../domain/values/abandonment-reason.js";
import { recoveryFollowUpSchedule } from "../../domain/recovery-follow-up-policy.js";

type RecoveryAttemptRow = Omit<RecoveryAttemptProps, "strategy" | "status" | "channel" | "abandonmentReason" | "deliveryMetadata"> & {
  strategyJson: unknown;
  status: string;
  channel: string;
  abandonmentReason: string;
  deliveryMetadata?: unknown;
};

@Injectable()
export class PrismaRecoveryAttemptRepository implements RecoveryAttemptRepositoryPort {
  private readonly logger = new Logger(PrismaRecoveryAttemptRepository.name);

  constructor(private readonly prisma: PrismaClient) {}

  async createIfAbsent(attempt: RecoveryAttempt): Promise<boolean> {
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.recoveryAttempt.create({ data: this.toCreateData(attempt) });
        await tx.recoveryAttemptClaim.create({
          data: { merchantId: attempt.merchantId, sessionId: attempt.sessionId, attemptId: attempt.id },
        });
      });
      return true;
    } catch (error) {
      // The unique claim arbitrates across replicas; the failed transaction
      // also rolls back the recovery_attempt row created immediately before it.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return false;
      throw error;
    }
  }

  async save(attempt: RecoveryAttempt): Promise<void> {
    await this.prisma.$transaction(async tx => {
      await tx.recoveryAttempt.upsert({
        where: { id: attempt.id },
        create: this.toCreateData(attempt),
        update: {
          ...this.templateReference(attempt),
          status: attempt.status,
          channel: attempt.channel,
          sentAt: attempt.sentAt,
          recoveredAt: attempt.recoveredAt,
          recoveredOrderId: attempt.recoveredOrderId,
          deliveryMetadata: attempt.deliveryMetadata ? attempt.deliveryMetadata as Prisma.InputJsonValue : Prisma.JsonNull,
        },
      });
      if (attempt.status === "sent" && attempt.sentAt && attempt.lastBuyerActivityAt) {
        const schedule = recoveryFollowUpSchedule(attempt.sentAt);
        await tx.recoveryFollowUp.createMany({ skipDuplicates: true, data: schedule.map(step => ({
          ...step, merchantId: attempt.merchantId, sessionId: attempt.sessionId, attemptId: attempt.id,
        })) });
        // Storefront carts normally expire after 72h, before a +72h reminder
        // following the five-minute quiet period. Retain only this live cart
        // through the final contact window; never recreate an expired cart.
        const checkout = await tx.checkoutSession.findUnique({ where: { merchantId_sessionId: {
          merchantId: attempt.merchantId, sessionId: attempt.sessionId,
        } }, select: { cart: true, conversationId: true } });
        const storedRef = (checkout?.cart as { cart_ref?: unknown } | null)?.cart_ref;
        const cartRef = typeof storedRef === "string" && storedRef.trim() ? storedRef : checkout?.conversationId;
        if (cartRef) await tx.storefrontCart.updateMany({ where: {
          merchantId: attempt.merchantId, sessionId: cartRef,
          expiresAt: { gt: attempt.sentAt, lt: schedule[1]!.expiresAt },
        }, data: { expiresAt: schedule[1]!.expiresAt } });
      }
      if (attempt.status === "recovered" || attempt.status === "expired") {
        await tx.recoveryFollowUp.updateMany({ where: { attemptId: attempt.id, merchantId: attempt.merchantId, status: "pending" },
          data: { status: "cancelled", reason: attempt.status === "recovered" ? "purchase_completed" : "recovery_expired" } });
      }
    });
  }

  async findById(id: string): Promise<RecoveryAttempt | null> {
    const row = await this.prisma.recoveryAttempt.findUnique({ where: { id } });
    return row ? this.toEntity(row) : null;
  }

  async findBySessionId(merchantId: string, sessionId: string): Promise<RecoveryAttempt[]> {
    const rows: RecoveryAttemptRow[] = await this.prisma.recoveryAttempt.findMany({
      where: { merchantId, sessionId },
      orderBy: { createdAt: "desc" },
    });
    return rows.map((r) => this.toEntity(r));
  }

  async existsForSession(merchantId: string, sessionId: string): Promise<boolean> {
    const count = await this.prisma.recoveryAttempt.count({
      where: { merchantId, sessionId },
    });
    return count > 0;
  }

  async findByMerchantAndStatus(merchantId: string, status: RecoveryAttemptStatus): Promise<RecoveryAttempt[]> {
    const rows: RecoveryAttemptRow[] = await this.prisma.recoveryAttempt.findMany({
      where: { merchantId, status },
      orderBy: { createdAt: "desc" },
    });
    return rows.map((r) => this.toEntity(r));
  }

  async findByMerchant(merchantId: string, options: ListRecoveryAttemptsOptions): Promise<RecoveryAttempt[]> {
    const rows: RecoveryAttemptRow[] = await this.prisma.recoveryAttempt.findMany({
      where: { merchantId, ...(options.status ? { status: options.status } : {}) },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: options.limit,
      skip: options.offset,
    });
    return rows.map((row) => this.toEntity(row));
  }

  async getMetrics(merchantId: string, from: Date, to: Date) {
    // One observation avoids mixing counts from different database snapshots.
    // Query failures propagate; unavailable metrics must never become estimates.
    const all: Pick<RecoveryAttemptRow, "strategyJson" | "status">[] = await this.prisma.recoveryAttempt.findMany({
      where: { merchantId, createdAt: { gte: from, lte: to } },
      select: { strategyJson: true, status: true },
    });
    const total = all.length;
    const recovered = all.filter((row) => row.status === "recovered").length;

    const strategies = all.flatMap(({ strategyJson }) => {
      if (!strategyJson || typeof strategyJson !== "object" || !("type" in strategyJson)) return [];
      return typeof strategyJson.type === "string" && strategyJson.type ? [strategyJson.type] : [];
    });
    const topStrategy = strategies.length > 0 ? mostFrequent(strategies) : null;

    return {
      total_abandoned: null,
      recovery_attempts: total,
      recovered,
      recovery_rate: total > 0 ? recovered / total : null,
      revenue_recovered_cents: null,
      top_strategy: topStrategy,
    };
  }

  private toEntity(row: RecoveryAttemptRow): RecoveryAttempt {
    return new RecoveryAttempt({
      id: row.id,
      merchantId: row.merchantId,
      sessionId: row.sessionId,
      globalUserId: row.globalUserId,
      abandonmentReason: row.abandonmentReason as AbandonmentReason,
      abandonmentScore: row.abandonmentScore,
      strategy: row.strategyJson as RecoveryStrategy,
      channel: row.channel as RecoveryChannel,
      sentAt: row.sentAt,
      status: row.status as RecoveryAttemptStatus,
      recoveredAt: row.recoveredAt,
      recoveredOrderId: row.recoveredOrderId,
      createdAt: row.createdAt,
      lastBuyerActivityAt: row.lastBuyerActivityAt,
      templateRevision: row.templateRevision,
      deliveryMetadata: row.deliveryMetadata as RecoveryDeliveryMetadata | null | undefined,
    });
  }

  private templateReference(attempt: RecoveryAttempt) {
    if (!attempt.props.templateRevision || !["email", "whatsapp_template"].includes(attempt.channel)) return {};
    return { templateMerchantId: attempt.merchantId, templateRevision: attempt.props.templateRevision,
      templateStep: 0, templateChannel: attempt.channel === "email" ? "email" : "whatsapp" };
  }

  private toCreateData(attempt: RecoveryAttempt) {
    return {
      ...this.templateReference(attempt),
      createdAt: attempt.createdAt,
      id: attempt.id,
      merchantId: attempt.merchantId,
      sessionId: attempt.sessionId,
      globalUserId: attempt.globalUserId,
      abandonmentReason: attempt.abandonmentReason,
      abandonmentScore: attempt.abandonmentScore,
      strategyJson: attempt.strategy as Prisma.InputJsonValue,
      channel: attempt.channel,
      sentAt: attempt.sentAt,
      status: attempt.status,
      recoveredAt: attempt.recoveredAt,
      recoveredOrderId: attempt.recoveredOrderId,
      lastBuyerActivityAt: attempt.lastBuyerActivityAt,
      deliveryMetadata: attempt.deliveryMetadata ? attempt.deliveryMetadata as Prisma.InputJsonValue : Prisma.JsonNull,
    };
  }
}

function mostFrequent(arr: string[]): string {
  const freq: Record<string, number> = {};
  for (const s of arr) freq[s] = (freq[s] ?? 0) + 1;
  return Object.entries(freq).sort((a, b) => b[1] - a[1])[0]![0];
}
