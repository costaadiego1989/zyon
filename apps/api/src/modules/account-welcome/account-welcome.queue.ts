import { Inject, Injectable } from "@nestjs/common";
import { createHash } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { PRISMA_CROSS_MERCHANT_CLIENT } from "../../shared/persistence/persistence.module.js";

export interface AccountWelcomeRequest { audience: "buyer" | "merchant"; accountId: string; merchantId?: string }
@Injectable()
export class AccountWelcomeQueue {
  constructor(@Inject(PRISMA_CROSS_MERCHANT_CLIENT) private readonly prisma: PrismaClient) {}
  async enqueue(input: AccountWelcomeRequest): Promise<void> {
    const eventId = `welcome_${createHash("sha256").update(`${input.audience}:${input.accountId}`).digest("hex")}`;
    await this.prisma.outboxMessage.createMany({ skipDuplicates: true, data: [{
      eventId, merchantId: input.merchantId || "platform", eventType: "account.welcome.requested",
      status: "pending", schemaVersion: 1, producer: "account-welcome", correlationId: eventId, causationId: input.accountId,
      occurredAt: new Date(), payload: { audience: input.audience, accountId: input.accountId, ...(input.merchantId ? { merchantId: input.merchantId } : {}) },
    }] });
  }
}
