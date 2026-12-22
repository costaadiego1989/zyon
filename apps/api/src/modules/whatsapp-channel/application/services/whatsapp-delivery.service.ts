import { Inject, Injectable, Optional } from "@nestjs/common";
import { Prisma, type PrismaClient } from "@prisma/client";
import { AsyncLocalStorage } from "node:async_hooks";
import { PRISMA_CLIENT } from "../../../../shared/persistence/persistence.module.js";
import { WHATSAPP_SENDER_PORT, type WhatsAppSenderPort } from "../../domain/ports/whatsapp-sender.port.js";
import type { WhatsAppInboxClaim } from "../../domain/ports/whatsapp-webhook-inbox.port.js";
import type { SendResponseInput } from "../use-cases/send-whatsapp-response.use-case.js";
import type { HumanInputReceipt } from "./whatsapp-human-message-router.js";
import { WhatsAppAiDispatchFence } from "./whatsapp-ai-dispatch-fence.js";
import { admitWhatsAppDeliveryInTransaction, currentWhatsAppExecution, startWhatsAppRequest, WhatsAppAiSuppressedError } from "../../../../shared/whatsapp/whatsapp-automation-context.js";
import type { WhatsAppHumanNotice } from "./whatsapp-human-intake.service.js";

export class WhatsAppDeliveryUncertainError extends Error {
  constructor() { super("whatsapp_delivery_requires_reconciliation"); }
}

@Injectable()
export class WhatsAppDeliveryService {
  private readonly context = new AsyncLocalStorage<{ claim: WhatsAppInboxClaim; captured: boolean; suppressed?: boolean; withoutReply?: boolean }>();
  constructor(
    @Inject(PRISMA_CLIENT) private readonly prisma: PrismaClient,
    @Inject(WHATSAPP_SENDER_PORT) private readonly sender: WhatsAppSenderPort,
    @Optional() private readonly aiFence?: WhatsAppAiDispatchFence,
  ) {}

  /** A human owns this turn; persist that no automated response is due. */
  async suppress(): Promise<void> {
    const context = this.context.getStore();
    if (!context) return;
    if (context.captured) throw new Error("whatsapp_response_scope_mismatch");
    const updated = await this.prisma.whatsAppDelivery.updateMany({where:{id:context.claim.id, merchantId:context.claim.merchantId,
      state:"processing", processingToken:context.claim.leaseToken},data:{state:"suppressed"}});
    if (updated.count !== 1) throw new WhatsAppDeliveryUncertainError();
    context.captured=true; context.suppressed=true;
  }

  /** Internal authenticated inbox context for legacy providers. */
  currentClaim(): WhatsAppInboxClaim | undefined { return this.context.getStore()?.claim; }

  /** Receipt of an incoming human conversation is not an outgoing message. */
  async acknowledgeHumanInput(receipt: HumanInputReceipt): Promise<void> {
    const context = this.context.getStore();
    if (!context || context.captured || context.claim.id !== receipt.inboxId) throw new Error("whatsapp_human_receipt_scope_mismatch");
    const updated = await this.prisma.whatsAppDelivery.updateMany({ where: { id: context.claim.id,
      merchantId: context.claim.merchantId, configId: context.claim.configId, state: "processing", processingToken: context.claim.leaseToken },
      data: { state: "acknowledged", response: { purpose: "human_received", receipt: { ...receipt } } } });
    if (updated.count !== 1) throw new WhatsAppDeliveryUncertainError();
    context.captured = true;context.withoutReply = true;
  }

  async capture(input: SendResponseInput): Promise<boolean> {
    const context = this.context.getStore();
    if (!context) return false;
    if (context.captured || context.claim.merchantId !== input.merchantId || context.claim.deviceId !== input.deviceId) throw new Error("whatsapp_response_scope_mismatch");
    const execution = currentWhatsAppExecution();
    const persist = (tx: Prisma.TransactionClient) => tx.whatsAppDelivery.updateMany({
      where: { id: context.claim.id, merchantId: input.merchantId, state: "processing", processingToken: context.claim.leaseToken },
      data: { response: { ...input, ...(execution ? { aiAuthority: execution.authority,
        ...(execution.notice ? { handoffNotice: execution.notice } : {}) } : {}) } as unknown as Prisma.InputJsonValue },
    });
    const updated = execution ? await this.prisma.$transaction(async tx => {
      await admitWhatsAppDeliveryInTransaction(tx, input.merchantId);
      return persist(tx);
    }) : await persist(this.prisma);
    if (updated.count !== 1) throw new WhatsAppDeliveryUncertainError();
    context.captured = true;
    return true;
  }

  async process(claim: WhatsAppInboxClaim, run: () => Promise<void>, ownsLease: () => Promise<boolean>,
    onSuppressed?: (authority: unknown) => Promise<HumanInputReceipt | undefined>) {
    let row = await this.prisma.whatsAppDelivery.findUnique({ where: { id: claim.id } });
    if (!row) {
      try {
        row = await this.prisma.whatsAppDelivery.create({ data: {
          id: claim.id, merchantId: claim.merchantId, configId: claim.configId,
          deviceId: claim.deviceId, state: "processing", processingToken: claim.leaseToken,
        } });
      } catch (error) {
        if ((error as { code?: string }).code !== "P2002") throw error;
        throw new WhatsAppDeliveryUncertainError();
      }
      const context: { claim: WhatsAppInboxClaim; captured: boolean; withoutReply?: boolean; suppressed?: boolean } = { claim, captured: false };
      try {
        if (!await ownsLease()) throw new WhatsAppDeliveryUncertainError();
        await this.context.run(context, run);
        if (!context.captured && this.aiFence) {
          const terminal = await this.aiFence.terminalSuppression(claim);
          if (terminal) {
            const updated = await this.prisma.whatsAppDelivery.updateMany({ where: { id: claim.id, merchantId: claim.merchantId,
              configId: claim.configId, deviceId: claim.deviceId, state: "processing", processingToken: claim.leaseToken }, data: {
              state: terminal.receipt ? "acknowledged" : "suppressed", response: { purpose: terminal.receipt ? "human_received" : "ai_suppressed",
                aiAuthority: terminal.authority, ...(terminal.receipt ? { receipt: terminal.receipt } : {}) } as unknown as Prisma.InputJsonValue,
            } });
            if (updated.count !== 1) throw new WhatsAppDeliveryUncertainError();
            context.captured = true;context.withoutReply = true;
          }
        }
        if (!context.captured) throw new Error("whatsapp_response_missing");
        if (context.suppressed || context.withoutReply) return;
        const updated = await this.prisma.whatsAppDelivery.updateMany({
          where: { id: claim.id, state: "processing", processingToken: claim.leaseToken }, data: { state: "ready" },
        });
        if (updated.count !== 1) throw new WhatsAppDeliveryUncertainError();
      } catch {
        await this.prisma.whatsAppDelivery.updateMany({ where: { id: claim.id, merchantId: claim.merchantId,
          configId: claim.configId, state: "processing", processingToken: claim.leaseToken }, data: { state: "processing_unknown" } });
        throw new WhatsAppDeliveryUncertainError();
      }
      row = await this.prisma.whatsAppDelivery.findUniqueOrThrow({ where: { id: claim.id } });
    }
    if (row.merchantId !== claim.merchantId || row.configId !== claim.configId) throw new Error("whatsapp_delivery_scope_mismatch");
    if (row.state === "sent" || row.state === "acknowledged") return;
    if (row.state === "suppressed") {
      const response = row.response as unknown as { aiAuthority?: unknown };
      const receipt = await onSuppressed?.(response.aiAuthority);
      if (receipt) await this.prisma.whatsAppDelivery.updateMany({ where: { id: row.id, merchantId: claim.merchantId, configId: claim.configId, state: "suppressed" },
        data: { state: "acknowledged", response: { purpose: "human_received", receipt: { ...receipt }, aiAuthority: response.aiAuthority } as Prisma.InputJsonValue } });
      return;
    }
    if (row.state !== "ready") {
      await this.prisma.whatsAppDelivery.updateMany({ where: { id: claim.id, state: { in: ["processing", "sending"] } }, data: { state: row.state === "sending" ? "submission_unknown" : "processing_unknown" } });
      throw new WhatsAppDeliveryUncertainError();
    }
    if (!await ownsLease()) throw new WhatsAppDeliveryUncertainError();
    const sending = await this.prisma.whatsAppDelivery.updateMany({ where: { id: claim.id, state: "ready" }, data: { state: "sending" } });
    if (sending.count !== 1) throw new WhatsAppDeliveryUncertainError();
    const response = row.response as unknown as SendResponseInput & { aiAuthority?: unknown; handoffNotice?: WhatsAppHumanNotice };
    let result;
    try {
      const submit = () => {
        const frame = currentWhatsAppExecution();
        const send = () => this.sender.sendText({ ...response, correlationId: row.id });
        return frame ? startWhatsAppRequest({ kind: "whatsapp", merchantId: response.merchantId,
          configId: frame.authority.configId, deviceId: response.deviceId, provider: response.provider ?? frame.authority.provider,
          accountId: frame.authority.accountId, recipient: response.toNumber }, send) : send();
      };
      result = this.aiFence ? await this.aiFence.restore(claim, response.aiAuthority, submit, response.handoffNotice) : await submit();
    } catch (error) {
      if (error instanceof WhatsAppAiSuppressedError) {
        // The fence proves no submission started. Persist that fact before
        // best-effort forwarding, so a crash cannot become a blind send retry.
        await this.prisma.whatsAppDelivery.updateMany({ where: { id: row.id, merchantId: claim.merchantId, configId: claim.configId, state: "sending" }, data: { state: "suppressed" } });
        const receipt = await onSuppressed?.(response.aiAuthority);
        if (receipt) await this.prisma.whatsAppDelivery.updateMany({ where: { id: row.id, merchantId: claim.merchantId, configId: claim.configId, state: "suppressed" }, data: {
          state: "acknowledged", response: { purpose: "human_received", receipt: { ...receipt }, aiAuthority: response.aiAuthority } as Prisma.InputJsonValue,
        } });
        return;
      }
      result = { status: "unknown" as const, messageId: "" };
    }
    if ((result.status === "sent" || result.status === "queued") && result.messageId) {
      await this.prisma.whatsAppDelivery.update({ where: { id: row.id }, data: { state: "sent", providerMessageId: result.messageId } });
      return;
    }
    if (result.status === "failed") {
      await this.prisma.whatsAppDelivery.updateMany({ where: { id: row.id, state: "sending" }, data: { state: "ready" } });
      throw new Error("whatsapp_send_rejected");
    }
    await this.prisma.whatsAppDelivery.updateMany({ where: { id: row.id, state: "sending" }, data: { state: "submission_unknown" } });
    if ((await this.prisma.whatsAppDelivery.findUniqueOrThrow({ where: { id: row.id } })).state === "sent") return;
    throw new WhatsAppDeliveryUncertainError();
  }

  // Called only after the provider webhook's signature and account have been verified.
  async reconcileMeta(merchantId: string, configId: string, input: { id?: string; status?: string; biz_opaque_callback_data?: string }) {
    if (!input.id || !["sent", "delivered", "read"].includes(input.status ?? "")) return;
    const correlationId = input.biz_opaque_callback_data;
    // Order notifications have their own row-locked receipt state machine.
    if (typeof correlationId === "string" && (correlationId.startsWith("order_notification:") || correlationId.startsWith("campaign_ready:") || correlationId.startsWith("support_message:") || correlationId.startsWith("idle_notification:") || correlationId.startsWith("service_notification:"))) return;
    await this.prisma.$transaction(async tx => {
      const row = await tx.whatsAppDelivery.findFirst({ where: {
        merchantId, configId,
        ...(correlationId ? { id: correlationId } : { providerMessageId: input.id }),
      } });
      if (row && (row.id.startsWith("order_notification:") || row.id.startsWith("campaign_ready:") || row.id.startsWith("support_message:") || row.id.startsWith("idle_notification:") || row.id.startsWith("service_notification:"))) return;
      if (!row || !["sending", "submission_unknown", "sent"].includes(row.state)) return;
      if (row.providerMessageId && row.providerMessageId !== input.id) return;
      await tx.whatsAppDelivery.update({ where: { id: row.id }, data: { state: "sent", providerMessageId: input.id } });
      await tx.whatsAppWebhookInbox.updateMany({ where: { id: row.id, merchantId, status: { in: ["blocked", "pending", "dead"] } }, data: { status: "processed", processedAt: new Date(), lastError: null, leaseToken: null, leaseExpiresAt: null } });
    });
  }

  listIssues(merchantId: string) {
    return this.prisma.whatsAppDelivery.findMany({
      where: { merchantId, state: { in: ["processing_unknown", "submission_unknown"] } },
      select: { id: true, state: true, updatedAt: true, providerMessageId: true },
      orderBy: { updatedAt: "desc" }, take: 50,
    });
  }
}
