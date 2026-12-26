import { presentationAssetUrl } from "../../domain/ui/commerce-animations.js";
import { RecoveryWorker, type RecoveryTask } from "../../../../shared/recovery/recovery-queue.js";
import { hasCartItems } from "../../../../shared/commerce/cart-items.js";
import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import type { CheckoutInterventionPolicy } from "@zyon/shared-types";
import { GenerateNudgeUseCase } from "../../../storefront/application/use-cases/generate-nudge.use-case.js";
import { idlePolicyFor } from "../../../checkout-settings/domain/idle-policy.js";
import { Prisma, type PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { PRISMA_CLIENT } from "../../../../shared/persistence/persistence.module.js";
import { withWhatsAppSubmission, type WhatsAppSubmission } from "../../../../shared/whatsapp/whatsapp-automation-context.js";
import { WhatsAppAiDispatchFence } from "./whatsapp-ai-dispatch-fence.js";
import { WHATSAPP_HANDOFF_READER, type WhatsAppHandoffReader } from "../../domain/ports/whatsapp-handoff-reader.port.js";
import { whatsappE164 } from "../../domain/services/whatsapp-phone.js";
import { WHATSAPP_SENDER_PORT, type WhatsAppSenderPort, type WhatsAppSendResult } from "../../domain/ports/whatsapp-sender.port.js";

type Candidate = { whatsappSessionId: string; deviceId: string; merchantId: string; configId: string; inboxId: string; id: string };
// A generation has up to 15 seconds. Only pre-submission reservations may expire.
const reservationMs = 30_000;
const maxDispatches = 4;
const object = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {};
const positive = (v: unknown, fallback: number) => typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : fallback;

// In-session assistance only. No offer, coupon, campaign or cart recovery template.
// Never touch lastActivityAt, the buyer's interactive controls or the cart clock.
@Injectable()
export class WhatsAppIdleJob implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WhatsAppIdleJob.name);
  private readonly worker: RecoveryWorker;
  get running() { return this.worker.running; }
  private stopped = false;
  private readonly active = new Set<string>();

  constructor(@Inject(PRISMA_CLIENT) private readonly db: PrismaClient,
    @Inject(WHATSAPP_HANDOFF_READER) private readonly handoff: WhatsAppHandoffReader,
    @Inject(WhatsAppAiDispatchFence) private readonly fence: WhatsAppAiDispatchFence,
    @Inject(WHATSAPP_SENDER_PORT) private readonly sender: WhatsAppSenderPort,
    @Inject(GenerateNudgeUseCase) private readonly nudges: GenerateNudgeUseCase) {
    this.worker = new RecoveryWorker(db, "idle", task => this.processScheduled(task), maxDispatches);
  }

  onModuleInit() { this.start(); }
  start(dedicated = false) { this.worker.start(15_000, dedicated); }
  runScheduled() { return this.worker.run(); }

  async onModuleDestroy() {
    await this.worker.stop();
    this.stopped = true;
  }

  async processScheduled(task: RecoveryTask) {
    if (Date.now() > task.dueAt.getTime() + 90_000) return;
    const dispatched = await this.scan(task);
    if (!dispatched && Date.now() + 15_000 <= task.dueAt.getTime() + 90_000) return new Date(Date.now() + 15_000);
  }

  async scan(task?: RecoveryTask) {
    // Bound the due window: a restart must not backfill dormant conversations.
    const now = new Date(Date.now());
    const expired = new Date(now.getTime() - reservationMs);
    const candidates = await this.db.$queryRaw<Candidate[]>(Prisma.sql`
      SELECT w.id AS "whatsappSessionId", w.device_id AS "deviceId", w.merchant_id AS "merchantId", i.config_id AS "configId",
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
      WHERE w.status = 'active'
        ${task ? Prisma.sql`AND w.merchant_id = ${task.merchantId} AND w.id = ${task.sourceId}` : Prisma.empty} AND left(w.device_id, 11) = 'META_CLOUD:'
        AND w.last_activity_at BETWEEN ${now}::timestamp - INTERVAL '62 minutes' AND ${now}::timestamp
        AND EXTRACT(EPOCH FROM (${now}::timestamp - w.last_activity_at)) BETWEEN idle.seconds AND idle.seconds + 90
        AND i.response_state->>'phase' = 'complete' AND COALESCE(s.mode, '') <> 'manual_only'
        AND (s.merchant_id IS NULL OR s.trigger_rules @> '[{"trigger":"idle_30_seconds","enabled":true}]'::jsonb)
        AND NOT EXISTS (SELECT 1 FROM whatsapp_deliveries d WHERE d.id = key.id
          AND NOT (d.state = 'idle_reserved' AND d.provider_message_id IS NULL AND d.updated_at <= ${expired}::timestamp))
      ORDER BY w.last_activity_at, w.id LIMIT 100`);
    if (task) return candidates.length ? this.dispatch(candidates[0]) : false;
    // A slow generation must not block other sessions or the next scheduled scan.
    const worker = async () => {
      while (!this.stopped && this.active.size < maxDispatches) {
        const candidate = candidates.shift();
        if (!candidate) return;
        if (this.active.has(candidate.id)) continue;
        this.active.add(candidate.id);
        try { await this.dispatch(candidate); }
        catch { this.logger.warn("whatsapp_idle_dispatch_unavailable"); }
        finally { this.active.delete(candidate.id); }
      }
    };
    await Promise.all(Array.from({ length: Math.min(maxDispatches, candidates.length) }, worker));
  }

  private suppress(reason: string): undefined {
    this.logger.log({ stage: "idle", reason });
    return undefined;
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
      state.buyerHub || state.buyerHubIdentity || state.payment || state.serviceBooking || session.postSaleContext) return this.suppress("session_unavailable");
    const turn = await tx.whatsAppWebhookInbox.findFirst({ where: { id: inboxId, merchantId, configId, deviceId: session.deviceId,
      kind: "message", status: "processed" } });
    if (!turn) return this.suppress("invalid_turn");
    const payload = object(turn.payload), response = object(turn.responseState);
    const now = Date.now();
    if (payload.merchantId !== merchantId || payload.deviceId !== session.deviceId || payload.ignored === true ||
      payload.provider !== "META_CLOUD" || payload.providerTimestampVerified !== true ||
      typeof payload.timestamp !== "number" || !Number.isSafeInteger(payload.timestamp) || payload.timestamp > now ||
      now - payload.timestamp >= 86400000 || typeof payload.fromNumber !== "string" || whatsappE164(payload.fromNumber) !== recipient ||
      response.sessionId !== session.id || response.sessionApplied !== true || response.purpose || response.offerConsent ||
      !Array.isArray(response.sent) || !response.sent.length || Object.values(object(response.receipts)).some(r => object(r).status === "failed") ||
      !this.fence.matchesCompletedTurn(locked, inboxId, response)) return this.suppress("invalid_turn");
    if (await tx.whatsAppWebhookInbox.findFirst({ where: { merchantId, configId, streamKey: turn.streamKey, kind: "message",
      OR: [{ status: { in: ["processing", "pending", "blocked"] } }, { createdAt: { gt: turn.createdAt } },
        { createdAt: turn.createdAt, id: { gt: turn.id } }] }, select: { id: true } })) return this.suppress("new_input");
    const settings = await tx.checkoutSetting.findUnique({ where: { merchantId } });
    const policy = object(settings?.interventionPolicy);
    const seconds = positive(policy.idleSeconds, 180);
    if (settings && (settings.mode === "manual_only" || !Array.isArray(settings.triggerRules) ||
      !settings.triggerRules.some(rule => object(rule).trigger === "idle_30_seconds" && object(rule).enabled === true))) return this.suppress("trigger_disabled");
    const sessionId = session.checkoutSessionId ?? state.conversationId;
    const scope = { merchantId, sessionId };
    const checkout = await tx.checkoutSession.findUnique({ where: { merchantId_sessionId: scope } });
    const elapsed = now - Math.max(session.lastActivityAt.getTime(), checkout?.updatedAt.getTime() ?? 0, payload.timestamp);
    if (seconds < 10 || seconds > 3600 || elapsed < seconds * 1000 || elapsed > (seconds + 90) * 1000)
      return this.suppress("outside_interval");
    if (await tx.completedOrder.findFirst({ where: scope, select: { id: true } }) ||
      await tx.paymentIntent.findFirst({ where: { ...scope, status: "approved" }, select: { id: true } }))
      return this.suppress("paid");
    if (await tx.recoveryAttempt.findFirst({ where: scope, select: { id: true } })) return this.suppress("recovery_started");
    const cart = object(checkout?.cart);
    const suppression = object(settings?.suppressionRules);
    if (Array.isArray(suppression.suppressedSteps) && suppression.suppressedSteps.includes(state.stage) ||
      Number(suppression.minimumCartValue ?? 0) > Number(cart.total ?? 0)) return this.suppress("suppressed_step");
    const previous = await tx.whatsAppDelivery.findMany({ where: { merchantId, configId, id: { startsWith: "idle_notification:", not: candidate.id },
      state: { in: ["sending", "submission_unknown", "sent", "notification_delivery_failed"] },
      response: { path: ["conversationId"], equals: state.conversationId } }, select: { createdAt: true }, orderBy: { createdAt: "desc" } });
    if (previous.length >= positive(policy.maxInterventionsPerSession, 3) ||
      previous.length && now - previous[0]!.createdAt.getTime() < positive(policy.cooldownSeconds, 120) * 1000) return this.suppress("session_limit");
    const accountId = object(response.aiAuthority).accountId;
    if (typeof accountId !== "string") return this.suppress("invalid_turn");
    const connection = this.fence.idleConnection(locked, { merchantId, configId, deviceId: session.deviceId,
      provider: config.provider, accountId, recipient });
    if (connection.kind !== "ready") return this.suppress("connection_changed");
    const hasCart = hasCartItems(cart.items);
    const stage = hasCart ? "cart" as const : "browsing" as const;
    const { revision } = idlePolicyFor(policy as unknown as CheckoutInterventionPolicy, "whatsapp");
    return { scope: connection.scope, conversationId: state.conversationId, stage, revision,
      settingsVersion: settings?.updatedAt.getTime(), lastActivity: session.lastActivityAt.getTime(),
      cartUpdatedAt: checkout?.updatedAt.getTime(), cartVersion: checkout?.version };
  }

  private async dispatch(candidate: Candidate) {
    const { id, merchantId, configId } = candidate;
    const processingToken = randomUUID();
    const key = { id, merchantId, configId };
    const attempt = await this.db.$transaction(async tx => {
      const now = Date.now();
      const data = { deviceId: candidate.deviceId, processingToken, state: "idle_reserved",
        createdAt: new Date(now), updatedAt: new Date(now) };
      // The inbox key identifies one verified buyer turn, independent of policy revisions.
      const reserved = await tx.whatsAppDelivery.createMany({ data: { ...key, ...data }, skipDuplicates: true });
      if (!reserved.count) {
        const renewed = await tx.whatsAppDelivery.updateMany({ where: { ...key, state: "idle_reserved",
          providerMessageId: null, updatedAt: { lte: new Date(now - reservationMs) } }, data });
        if (!renewed.count) return;
      }
      const current = await this.eligible(tx, candidate);
      if (!current) await tx.whatsAppDelivery.deleteMany({ where: { ...key, processingToken, state: "idle_reserved" } });
      return current;
    });
    if (!attempt) return;
    const unsubmitted = { ...key, processingToken, providerMessageId: null };
    let text: string;
    try {
      const composed = await this.nudges.executeIdle({ merchantId, channel: "whatsapp", stage: attempt.stage,
        expectedRevision: attempt.revision });
      if (composed.stage !== attempt.stage || composed.revision !== attempt.revision) throw new Error("idle_revision_conflict");
      text = composed.message;
    } catch {
      await this.db.whatsAppDelivery.deleteMany({ where: { ...unsubmitted, state: "idle_reserved" } });
      return this.suppress("composition_invalidated");
    }
    // Commit the durable send barrier before the adapter can initiate a request.
    const submission = await this.db.whatsAppDelivery.updateMany({ where: { ...key, processingToken,
      state: "idle_reserved", updatedAt: { gt: new Date(Date.now() - reservationMs) } },
      data: { state: "sending", createdAt: new Date(Date.now()),
        response: { kind: "idle_notification", conversationId: attempt.conversationId, providerAccountId: attempt.scope.accountId } } });
    if (!submission.count) return;
    let started = false;
    let stickerStarted = false;
    const frame = (sticker: boolean): WhatsAppSubmission => ({ requestScope: attempt.scope, startRequest: async (request, start) => {
      const box = await this.db.$transaction(async tx => {
        // Retain the current channel and policy through synchronous request initiation.
        await tx.$queryRaw(Prisma.sql`SELECT id FROM whatsapp_channel_configs
          WHERE id = ${configId} AND merchant_id = ${merchantId} FOR SHARE`);
        await tx.$queryRaw(Prisma.sql`SELECT merchant_id FROM checkout_settings
          WHERE merchant_id = ${merchantId} FOR SHARE`);
        const live = await this.eligible(tx, candidate);
        if (!live) throw new Error("idle_authority_changed");
        const reason = this.fence.idleInvalidation(attempt, live, sticker ? id + ":sticker" : id, request);
        if (reason || (sticker ? stickerStarted : started) || !await tx.whatsAppDelivery.findFirst({
          where: { ...key, processingToken, state: sticker ? "sent" : "sending" } })) {
          this.suppress(reason ?? "reservation_lost");
          throw new Error("idle_authority_changed");
        }
        if (sticker) stickerStarted = true;
        else started = true;
        const pending = start();
        void pending.catch(() => {});
        return { pending };
      });
      return box.pending;
    } });
    let result: WhatsAppSendResult;
    try {
      result = await withWhatsAppSubmission(frame(false), () => this.sender.sendText({ provider: "META_CLOUD",
        deviceId: attempt.scope.deviceId, toNumber: attempt.scope.recipient!, correlationId: id, text }));
    } catch { result = { messageId: "", status: "unknown" }; }
    const sending = { ...unsubmitted, state: "sending" };
    if (!started) {
      await this.db.whatsAppDelivery.deleteMany({ where: sending });
      return;
    }
    const accepted = result.status === "sent" && !!result.messageId;
    const recorded = await this.db.whatsAppDelivery.updateMany({ where: sending,
      data: { state: accepted ? "sent" : result.status === "failed" ? "notification_delivery_failed" : "submission_unknown",
        providerMessageId: accepted ? result.messageId : null } });
    // Only the worker that committed the accepted text may add the sticker.
    // Recheck the buyer's inactivity before the second provider request.
    const link = presentationAssetUrl("idle-v1.webp");
    if (accepted && recorded.count === 1 && link) {
      try {
        const sticker = await withWhatsAppSubmission(frame(true), () => this.sender.sendText({
          provider: "META_CLOUD", deviceId: attempt.scope.deviceId, toNumber: attempt.scope.recipient!,
          correlationId: id + ":sticker", text: "", uiMessage: { type: "sticker", media: { link } },
        }));
        if (sticker.status !== "sent") this.logger.warn("whatsapp_idle_sticker_unavailable");
      } catch { this.logger.warn("whatsapp_idle_sticker_unavailable"); }
    }
    return true;
  }
}
