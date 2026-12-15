import assert from "node:assert/strict";
import test from "node:test";
import { TenantContextService } from "../../../shared/tenant/tenant-context.service.js";
import {
  currentWhatsAppSubmissionScope,
  startWhatsAppRequest,
} from "../../../shared/whatsapp/whatsapp-automation-context.js";
import { enqueueStaffAlertWithin } from "../application/support-case-alert-state.js";
import { SupportCaseAlertConsumer } from "../application/services/support-case-alert.consumer.js";

for (const changed of [false, true])
  test(
    "SUP-03 concurrent and repeated staff dispatch, recipient changed=" +
      changed,
    async () => {
      const merchantId = "store",
        configId = "config",
        deviceId = "device",
        provider = "META_CLOUD",
        accountId = "90001888",
        recipient = "+5511999999999";
      const binding = {
        merchantId,
        configId,
        id: "binding",
        ticketId: "ticket",
        epoch: 1,
        whatsappSessionId: "session",
        mode: "waiting_human",
        assignedOperatorId: null,
      };
      const config = {
        merchantId,
        id: configId,
        deviceId,
        provider,
        enabled: true,
        status: "ACTIVE",
        credentials: {
          phoneNumberId: accountId,
          wabaId: "90001999",
          accessToken: "synthetic-local",
        },
      };
      const setting = { fallbackWhatsapp: recipient, version: 1 };
      const now = new Date();
      const messages: string[] = [];
      let delivery: Record<string, unknown> = {},
        event: Record<string, unknown> = {};
      const tx = {
        $queryRaw: async () => [{ now }],
        $transaction: async (work: (client: unknown) => Promise<void>) =>
          work(tx),
        merchant: { findUnique: async () => ({ name: "Loja" }) },
        supportNotificationSetting: { findUnique: async () => setting },
        whatsAppChannelConfig: {
          findFirst: async () => config,
          findFirstOrThrow: async () => config,
        },
        supportTicket: {
          findFirst: async () => ({
            sessionId: "session",
            source: "whatsapp",
            mergedIntoId: null,
            status: "open",
          }),
        },
        whatsAppWebhookInbox: {
          findFirst: async () => ({
            merchantId,
            configId,
            deviceId,
            kind: "message",
            createdAt: now,
            payload: {
              merchantId,
              provider,
              deviceId,
              fromNumber: recipient,
              timestamp: now.getTime(),
              authenticatedAccount: { provider, accountId },
            },
          }),
        },
        whatsAppDelivery: {
          create: async ({ data }: { data: typeof delivery }) => {
            delivery = { ...data, providerMessageId: null };
          },
          findFirst: async () => delivery,
          updateMany: async ({
            data,
            where,
          }: {
            data: typeof delivery;
            where: typeof delivery;
          }) => {
            for (const [key, value] of Object.entries(where))
              assert.equal(delivery[key], value);
            delivery = { ...delivery, ...data };
            return { count: 1 };
          },
        },
        outboxMessage: {
          upsert: async ({ create }: { create: typeof event }) => {
            if (create.eventType !== "whatsapp.support.case_alert.requested")
              return;
            event = {
              ...create,
              status: "processing",
              leaseToken: "lease",
              leaseExpiresAt: new Date(now.getTime() + 60000),
            };
          },
          findFirst: async () => event,
        },
      };
      await enqueueStaffAlertWithin(tx as never, binding as never);
      assert.equal(delivery.state, "queued");
      if (changed) setting.version++;
      const locks = {
        withReadLock: async (
          _: unknown,
          work: (db: unknown, locked: unknown) => Promise<void>
        ) => work(tx, { binding, session: { id: "session", deviceId } }),
      };
      const sender = {
        sendText: async ({ toNumber }: { toNumber: string }) =>
          startWhatsAppRequest(currentWhatsAppSubmissionScope()!, async () => {
            messages.push(toNumber);
            return { status: "sent", messageId: "local-confirmation" };
          }),
      };
      const consumer = new SupportCaseAlertConsumer(
        tx as never,
        locks as never,
        sender as never,
        {} as never,
        {} as never,
        new TenantContextService()
      );
      const dispatch = () =>
        consumer.handle({ ...event, deliveryLeaseToken: "lease" } as never);
      await Promise.all([dispatch(), dispatch()]);
      await dispatch();
      assert.equal(delivery.state, changed ? "unavailable" : "accepted");
      assert.deepEqual(messages, changed ? [] : [recipient]);
    }
  );
