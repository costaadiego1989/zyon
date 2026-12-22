import type { Prisma, CheckoutSession } from "@prisma/client";
import { readStoredServiceOrigin } from "../../../../shared/bookings/service-checkout-provenance.js";
import { persistJourneyEvent } from "../../../../shared/persistence/journey-event.js";
import { resolve, sessionKey, type JourneyBinding } from "../../domain/services/journey-link.js";

const stages = ["entry", "ad_referral", "product_viewed", "cart_added", "cart_removed", "cart_cleared", "checkout_started", "payment_selected", "payment_confirmed", "refund_confirmed"] as const;
const rejectionReasons = ["invalid_event", "invalid_binding", "invalid_origin", "missing_consent", "unverified_account"] as const;

type JourneyChannel = "whatsapp" | "storefront" | null;
export interface JourneyEvidence {
  merchantId: string;
  /** Identifies a single occurrence, including the source system and operation. */
  sourceKey: string;
  occurredAt: Date;
  channel: JourneyChannel;
  stage: typeof stages[number];
  session: JourneyBinding;
  orderId?: string;
  whatsappSessionId?: string;
  referralAdId?: string;
  expiresAt?: Date;
}

function channelName(channel: JourneyChannel): string {
  return channel === "whatsapp" || channel === "storefront" ? channel : "unknown";
}

export async function rejectJourneyOrigin(
  tx: Prisma.TransactionClient, merchantId: string, channel: JourneyChannel, reason: typeof rejectionReasons[number]
): Promise<void> {
  const key = { merchantId, channel: channelName(channel), reason: rejectionReasons.includes(reason) ? reason : "invalid_origin" };
  await tx.salesJourneyRejection.upsert({
    where: { merchantId_channel_reason: key }, create: key, update: { count: { increment: 1 } }
  });
}

/** The caller owns the transaction and supplies only server-verified session links. */
export async function appendJourneyEvent(tx: Prisma.TransactionClient, evidence: JourneyEvidence): Promise<void> {
  const { merchantId, sourceKey, occurredAt, stage, session, channel, orderId, expiresAt } = evidence;
  if (!merchantId?.trim()) throw new Error("journey_scope");
  if (typeof sourceKey !== "string" || !sourceKey.trim() || sourceKey.length > 512 || !stages.includes(stage)
    || (channel !== null && channelName(channel) === "unknown")
    || !(occurredAt instanceof Date) || !Number.isFinite(occurredAt.getTime())
    || (expiresAt !== undefined && (!(expiresAt instanceof Date) || !Number.isFinite(expiresAt.getTime())))
    || (stage === "ad_referral" ? channel !== "whatsapp" || session.sessionKind !== "conversation"
      || !evidence.whatsappSessionId || !/^\d{1,40}$/.test(evidence.referralAdId ?? "") : evidence.referralAdId !== undefined)
    || (stage === "payment_confirmed" || stage === "refund_confirmed" ? !orderId?.trim() : orderId !== undefined)) {
    return rejectJourneyOrigin(tx, merchantId, channel, "invalid_event");
  }
  try {
    resolve(merchantId, [session]);
  } catch {
    return rejectJourneyOrigin(tx, merchantId, channel, "invalid_binding");
  }
  const parent = session.serverParent;
  const sources = [sessionKey(session)];
  if (parent) sources.push(sessionKey(parent));
  await persistJourneyEvent(tx, sourceKey, sources, {
    merchantId, occurredAt, stage, channel, orderId, expiresAt,
    whatsappSessionId: evidence.whatsappSessionId, referralAdId: evidence.referralAdId,
    sessionKind: session.sessionKind, sessionId: session.sessionId, revision: session.revision,
    parentKind: parent?.sessionKind, parentSessionId: parent?.sessionId, parentRevision: parent?.revision
  });
}

/** A channel receipt is server-owned. Unknown/legacy sessions still supply the
 * observed stage, without a guessed channel or a client-selected parent. */
export async function appendCheckoutStage(
  tx: Prisma.TransactionClient, row: CheckoutSession, stage: "checkout_started" | "payment_selected", occurredAt: Date
): Promise<void> {
  const { merchantId, sessionId, cart } = row;
  let channel: JourneyChannel = null;
  if (row.serviceOriginProof) {
    try { channel = readStoredServiceOrigin(row); }
    catch { await rejectJourneyOrigin(tx, merchantId, null, "invalid_origin"); }
  }
  const reference = channel && cart && typeof cart === "object" && !Array.isArray(cart)
    && cart.source === "storefront" ? cart.cart_ref : null;
  const parent = typeof reference === "string" && /^[A-Za-z0-9_.:-]{1,160}$/.test(reference)
    ? { merchantId, sessionKind: "cart" as const, sessionId: reference, revision: 0 } : undefined;
  await appendJourneyEvent(tx, {
    merchantId, sourceKey: "checkout:" + stage + ":" + sessionId, channel, stage, occurredAt,
    session: { merchantId, sessionKind: "checkout", sessionId, revision: 0, serverParent: parent }
  });
}
