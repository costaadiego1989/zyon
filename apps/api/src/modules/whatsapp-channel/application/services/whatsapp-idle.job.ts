import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { Prisma, type PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { PRISMA_CLIENT } from "../../../../shared/persistence/persistence.module.js";
import { withWhatsAppSubmission, type WhatsAppSubmission } from "../../../../shared/whatsapp/whatsapp-automation-context.js";
import { WhatsAppAiDispatchFence } from "./whatsapp-ai-dispatch-fence.js";
import { PrismaWhatsAppHandoffRepository } from "../../infrastructure/repositories/prisma-whatsapp-handoff.repository.js";
import { MetaCloudSenderAdapter } from "../../infrastructure/adapters/meta-cloud-sender.adapter.js";
import { decodeWhatsAppCredentials } from "../../infrastructure/repositories/whatsapp-credential-codec.js";
import { whatsappE164 } from "../../domain/services/whatsapp-phone.js";
import { operatorConnection } from "../../domain/services/whatsapp-operator-connection.js";
import type { WhatsAppSendResult } from "../../domain/ports/whatsapp-sender.port.js";

type Candidate = { whatsappSessionId: string; merchantId: string; configId: string; inboxId: string; id: string };
const object = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {};
const positive = (v: unknown, fallback: number) => typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : fallback;

// In-session assistance only. No offer, coupon, campaign or cart recovery template.
// Never touch lastActivityAt, the buyer's interactive controls or the cart clock.
@Injectable()
export class WhatsAppIdleJob implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WhatsAppIdleJob.name);
  private timer?: ReturnType<typeof setInterval>;
  private running?: Promise<void>;
  private stopped = false;

  constructor(@Inject(PRISMA_CLIENT) private readonly db: PrismaClient,
    private readonly handoff: PrismaWhatsAppHandoffRepository,
    private readonly fence: WhatsAppAiDispatchFence,
    private readonly sender: MetaCloudSenderAdapter) {}

  onModuleInit() {
    this.timer = setInterval(() => {
      this.running ??= this.scan().catch(() => this.logger.error("whatsapp_idle_scan_failed"))
        .finally(() => { this.running = undefined; });
    }, 15_000);
    this.timer.unref();
  }

  async onModuleDestroy() {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    await this.running;
  }

  async scan() {
    // Bound the due window: a restart must not backfill dormant conversations.
    const candidates = await this.db.$queryRaw<Candidate[]>(Prisma.sql`
      SELECT w.id AS "whatsappSessionId", w.merchant_id AS "merchantId", i.config_id AS "configId",
        i.id AS "inboxId", key.id
      FROM whatsapp_sessions w
      LEFT JOIN checkout_settings s ON s.merchant_id = w.merchant_id
      JOIN LATERAL (
        SELECT id, config_id, status, response_state FROM whatsapp_webhook_inbox
        WHERE merchant_id = w.merchant_id AND device_id = w.device_id AND kind = 'message'
          AND stream_key = encode(sha256(convert_to(
            '[' || to_json(w.merchant_id)::text || ',' || to_json(substring(w.device_id FROM 12))::text ||
            ',"message",' || to_json(regexp_replace(w.buyer_phone, '[^0-9]', '', 'g'))::text || ']', 'UTF8')), 'hex')
        ORDER BY created_at DESC, id DESC LIMIT 1
      ) i ON i.status = 'processed' AND i.response_state->>'sessionId' = w.id
      CROSS JOIN LATERAL (SELECT 'idle_notification:' || encode(sha256(convert_to(i.id, 'UTF8')), 'hex') AS id) key
      CROSS JOIN LATERAL (SELECT CASE WHEN jsonb_typeof(s.intervention_policy->'idleSeconds') = 'number'
        THEN (s.intervention_policy->>'idleSeconds')::numeric ELSE 180 END AS seconds) idle
      WHERE w.status = 'active' AND left(w.device_id, 11) = 'META_CLOUD:'
        AND w.last_activity_at BETWEEN (NOW() AT TIME ZONE 'UTC') - INTERVAL '62 minutes' AND (NOW() AT TIME ZONE 'UTC')
        AND EXTRACT(EPOCH FROM ((NOW() AT TIME ZONE 'UTC') - w.last_activity_at)) BETWEEN idle.seconds AND idle.seconds + 90
        AND i.response_state->>'phase' = 'complete' AND COALESCE(s.mode, '') <> 'manual_only'
        AND (s.merchant_id IS NULL OR s.trigger_rules @> '[{"trigger":"idle_30_seconds","enabled":true}]'::jsonb)
        AND NOT EXISTS (SELECT 1 FROM whatsapp_deliveries d WHERE d.id = key.id)
      ORDER BY w.last_activity_at DESC, w.id LIMIT 100`);
    for (const candidate of candidates) {
      if (this.stopped) return;
      try { await this.dispatch(candidate); }
      catch (error) {
        if ((error as { code?: string })?.code !== "P2002") this.logger.warn("whatsapp_idle_dispatch_unavailable");
      }
    }
  }

  private async eligible(tx: Prisma.TransactionClient, candidate: Candidate) {
    if (this.stopped) return;
    const { merchantId, configId, inboxId } = candidate;
    const locked = await this.handoff.readLocked(tx, candidate);
    const { config, session } = locked;
    const state = object(session.conversationState);
    const recipient = whatsappE164(session.buyerPhone);
    if (!recipient || config.provider !== "META_CLOUD" || !config.enabled || config.status !== "ACTIVE" ||
      session.status !== "active" || locked.binding && locked.binding.mode !== "ai" ||
      !["store", "checkout"].includes(String(state.stage)) || typeof state.conversationId !== "string" ||
      state.buyerHub || state.buyerHubIdentity || state.payment || state.serviceBooking || session.postSaleContext) return;
    const turn = await tx.whatsAppWebhookInbox.findFirst({ where: { id: inboxId, merchantId, configId, deviceId: session.deviceId,
      kind: "message", status: "processed" } });
    if (!turn) return;
    const payload = object(turn.payload), response = object(turn.responseState);
    const now = Date.now();
    if (payload.merchantId !== merchantId || payload.deviceId !== session.deviceId || payload.ignored === true ||
      payload.provider !== "META_CLOUD" || payload.providerTimestampVerified !== true ||
      typeof payload.timestamp !== "number" || !Number.isSafeInteger(payload.timestamp) || payload.timestamp > now ||
      now - payload.timestamp >= 86400000 || typeof payload.fromNumber !== "string" || whatsappE164(payload.fromNumber) !== recipient ||
      response.sessionId !== session.id || response.sessionApplied !== true || response.purpose || response.offerConsent ||
      !Array.isArray(response.sent) || !response.sent.length || Object.values(object(response.receipts)).some(r => object(r).status === "failed") ||
      !this.fence.matchesCompletedTurn(locked, inboxId, response)) return;
    if (await tx.whatsAppWebhookInbox.findFirst({ where: { merchantId, configId, streamKey: turn.streamKey, kind: "message",
      OR: [{ status: { in: ["processing", "pending", "blocked"] } }, { createdAt: { gt: turn.createdAt } },
        { createdAt: turn.createdAt, id: { gt: turn.id } }] }, select: { id: true } })) return;
    const settings = await tx.checkoutSetting.findUnique({ where: { merchantId } });
    const policy = object(settings?.interventionPolicy);
    const seconds = positive(policy.idleSeconds, 180);
    if (settings && (settings.mode === "manual_only" || !Array.isArray(settings.triggerRules) ||
      !settings.triggerRules.some(rule => object(rule).trigger === "idle_30_seconds" && object(rule).enabled === true))) return;
    const sessionId = session.checkoutSessionId ?? state.conversationId;
    const scope = { merchantId, sessionId };
    const checkout = await tx.checkoutSession.findUnique({ where: { merchantId_sessionId: scope } });
    const elapsed = now - Math.max(session.lastActivityAt.getTime(), checkout?.updatedAt.getTime() ?? 0, payload.timestamp);
    if (seconds < 10 || seconds > 3600 || elapsed < seconds * 1000 || elapsed > (seconds + 90) * 1000 ||
      await tx.completedOrder.findFirst({ where: scope, select: { id: true } }) ||
      await tx.paymentIntent.findFirst({ where: { ...scope, status: "approved" }, select: { id: true } }) ||
      await tx.recoveryAttempt.findFirst({ where: scope, select: { id: true } })) return;
    const cart = object(checkout?.cart);
    const suppression = object(settings?.suppressionRules);
    if (Array.isArray(suppression.suppressedSteps) && suppression.suppressedSteps.includes(state.stage) ||
      Number(suppression.minimumCartValue ?? 0) > Number(cart.total ?? 0)) return;
    const previous = await tx.whatsAppDelivery.findMany({ where: { merchantId, configId, id: { startsWith: "idle_notification:", not: candidate.id },
      response: { path: ["conversationId"], equals: state.conversationId } }, select: { createdAt: true }, orderBy: { createdAt: "desc" } });
    if (previous.length >= positive(policy.maxInterventionsPerSession, 3) ||
      previous.length && now - previous[0]!.createdAt.getTime() < positive(policy.cooldownSeconds, 120) * 1000) return;
    const credentials = decodeWhatsAppCredentials(object(config.credentials));
    const accountId = object(response.aiAuthority).accountId;
    if (typeof accountId !== "string") return;
    const connection = operatorConnection({ id: config.id, merchantId, provider: config.provider, status: config.status,
      enabled: config.enabled, credentials, createdAt: config.createdAt, updatedAt: config.updatedAt, deviceId: config.deviceId ?? undefined },
      { merchantId, configId, deviceId: session.deviceId, provider: config.provider, accountId, recipient });
    if (connection.kind !== "ready") return;
    const hasCart = Array.isArray(cart.items) && cart.items.length > 0;
    return { scope: connection.scope, conversationId: state.conversationId, text: hasCart
      ? "Quer ajuda para conferir os itens do carrinho ou tirar uma dúvida antes de finalizar?"
      : "Posso ajudar a encontrar um produto ou esclarecer alguma dúvida?" };
  }

  private async dispatch(candidate: Candidate) {
    const { id, merchantId, configId } = candidate;
    const processingToken = randomUUID();
    const attempt = await this.db.$transaction(async tx => {
      const current = await this.eligible(tx, candidate);
      if (!current) return;
      await tx.whatsAppDelivery.create({ data: { id, merchantId, configId, deviceId: current.scope.deviceId, processingToken,
        state: "sending", response: { kind: "idle_notification", conversationId: current.conversationId, providerAccountId: current.scope.accountId } } });
      return current;
    });
    if (!attempt) return;
    let started = false;
    const frame: WhatsAppSubmission = { requestScope: attempt.scope, startRequest: async (request, start) => {
      const box = await this.db.$transaction(async tx => {
        const live = await this.eligible(tx, candidate);
        if (!live || live.text !== attempt.text || live.conversationId !== attempt.conversationId || started ||
          request.messageId !== id || Object.entries(live.scope).some(([key, v]) => Reflect.get(request, key) !== v) ||
          !await tx.whatsAppDelivery.findFirst({ where: { id, merchantId, configId, processingToken, state: "sending" } }))
          throw new Error("idle_authority_changed");
        started = true;
        const pending = start();
        void pending.catch(() => {});
        return { pending };
      });
      return box.pending;
    } };
    let result: WhatsAppSendResult;
    try {
      result = await withWhatsAppSubmission(frame, () => this.sender.sendText({ provider: "META_CLOUD",
        deviceId: attempt.scope.deviceId, toNumber: attempt.scope.recipient!, correlationId: id, text: attempt.text }));
    } catch { result = { messageId: "", status: "unknown" }; }
    const accepted = started && result.status === "sent" && !!result.messageId;
    await this.db.whatsAppDelivery.updateMany({ where: { id, merchantId, configId, processingToken, state: "sending", providerMessageId: null },
      data: { state: accepted ? "sent" : !started ? "suppressed" : result.status === "failed" ? "notification_delivery_failed" : "submission_unknown",
        providerMessageId: accepted ? result.messageId : null } });
  }
}
