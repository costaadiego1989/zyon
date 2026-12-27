import type { Prisma } from "@prisma/client";
import { assertPaymentAmount, orderTotalCents, type PaymentAmountBreakdown } from "../../payment/domain/payment-amount.js";
import type { AttributedOrder, CampaignRevenue } from "../domain/campaign-revenue.js";

type Match = {
  order_id: string; campaign_id: string; order_total: string; payment_id: string;
  payment_status: string; amount_cents: number; approved_amount_cents: number | null;
  amount_breakdown: PaymentAmountBreakdown | null; refund: bigint; paid_at: Date;
  responded_at: Date; conflicting_ad: boolean;
};

// This projection never writes orders or charges. It intentionally covers only
// verified replies with complete payment evidence. Re-read refunds on each report.
export async function verifiedCampaignRevenue(db: Prisma.TransactionClient, merchant: string, campaign: string): Promise<CampaignRevenue | null> {
  const rows = await db.$queryRaw<Match[]>`
    WITH eligible AS (
      SELECT r.campaign_id::text AS campaign_id, b.created_at AS responded_at,
        v.external_id AS cart_id, b.data->>'authorId' AS buyer_id, b.merchant_id
      FROM marketing_messages b
      JOIN marketing_conversations v ON v.merchant_id=b.merchant_id AND v.id=b.conversation_id AND v.channel='whatsapp'
      JOIN marketing_contacts ct ON ct.merchant_id=v.merchant_id AND ct.id=v.contact_id
        AND ct.data->>'accountId'=b.data->>'authorId'
      JOIN marketing_campaign_recipients r ON r.merchant_id=b.merchant_id AND r.contact_id=v.contact_id
        AND r.provider_message_id=b.data->>'replyToProviderMessageId' AND r.status IN ('delivered','read')
      JOIN marketing_campaigns c ON c.merchant_id=r.merchant_id AND c.id=r.campaign_id
        AND c.data->>'version'=r.data->>'campaignVersion'
        AND c.data->>'approvedVersion'=c.data->>'version'
      JOIN marketing_messages s ON s.merchant_id=r.merchant_id AND s.dedup_key='campaign:'||r.id::text
        AND s.provider_message_id=r.provider_message_id AND s.data->>'role'='system'
        AND s.data->>'campaignId'=r.campaign_id::text AND s.data->>'content'=c.data->>'body'
        AND s.data->>'authorId'=c.data->>'approvedBy' AND s.data->>'status' IN ('delivered','read')
      JOIN marketing_consents g ON g.merchant_id=v.merchant_id AND g.contact_id=v.contact_id
        AND g.channel='whatsapp' AND g.data->>'status'='granted' AND g.recorded_at<=s.created_at
      WHERE b.merchant_id=${merchant} AND b.data->>'role'='buyer' AND b.provider_message_id IS NOT NULL
        AND b.data ? 'replyToProviderMessageId' AND b.created_at>=s.created_at
        AND EXISTS (SELECT 1 FROM marketing_campaign_recipients target
          WHERE target.merchant_id=r.merchant_id AND target.campaign_id=${campaign}::uuid
            AND target.contact_id=r.contact_id AND target.status IN ('delivered','read'))
        AND NOT EXISTS (SELECT 1 FROM marketing_campaign_recipients x WHERE x.merchant_id=r.merchant_id
          AND x.provider_message_id=r.provider_message_id AND x.id<>r.id)
    ), matches AS (
      SELECT e.campaign_id,e.responded_at,o.id AS order_id,o.order_total::text AS order_total,
        p.id AS payment_id,p.status AS payment_status,p.amount_cents,p.approved_amount_cents,p.amount_breakdown,
        paid.paid_at,
        (SELECT coalesce(sum(rf.amount_in_cents),0) FROM returns t JOIN return_refunds rf ON rf.return_id=t.id
         WHERE t.merchant_id=o.merchant_id AND (t.order_id=o.id OR t.order_id=o.external_order_id)
           AND rf.status='COMPLETED') AS refund,
        EXISTS (SELECT 1 FROM meta_ads_agent_records a WHERE a.merchant_id=o.merchant_id AND a.kind='attribution_touch'
          AND a.payload->>'sessionId' IN (e.cart_id,cs.session_id)
          AND CASE WHEN pg_input_is_valid(a.payload->>'observedAt','timestamp with time zone')
            THEN (a.payload->>'observedAt')::timestamptz BETWEEN paid.paid_at - interval '168 hours' AND paid.paid_at
            ELSE true END) AS conflicting_ad
      FROM eligible e
      JOIN checkout_sessions cs ON cs.merchant_id=e.merchant_id AND cs.cart->>'cart_ref'=e.cart_id AND cs.global_user_id=e.buyer_id
      JOIN completed_orders o ON o.merchant_id=cs.merchant_id AND o.session_id=cs.session_id AND o.currency='BRL'
      JOIN payment_intents p ON p.merchant_id=o.merchant_id AND p.session_id=o.session_id
        AND p.currency=o.currency AND p.status IN ('approved','refunded','chargeback_won')
      JOIN LATERAL (SELECT min(CASE WHEN pg_input_is_valid(h->>'occurredAt','timestamp with time zone')
          THEN (h->>'occurredAt')::timestamptz END) AS paid_at
        FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p.status_history)='array' THEN p.status_history ELSE '[]' END) h
        WHERE h->>'status'='approved') paid ON true
      WHERE e.responded_at BETWEEN paid.paid_at - interval '168 hours' AND paid.paid_at
        AND EXISTS (SELECT 1 FROM eligible wanted WHERE wanted.campaign_id=${campaign}
          AND wanted.cart_id=e.cart_id AND wanted.buyer_id=e.buyer_id)
    ) SELECT * FROM matches ORDER BY paid_at,order_id,responded_at DESC LIMIT 10001`;
  if (rows.length > 10000) return null;
  const choices = new Map<string, Match[]>();
  for (const row of rows) {
    const orders = choices.get(row.order_id) ?? [];
    orders.push(row);
    choices.set(row.order_id, orders);
  }
  const orders: AttributedOrder[] = [];
  let totalCents = 0;
  for (const candidates of choices.values()) {
    const first = candidates[0];
    if (first.conflicting_ad || first.campaign_id !== campaign ||
        candidates.some(r => r.payment_id !== first.payment_id ||
          (r.responded_at.getTime() === first.responded_at.getTime() && r.campaign_id !== campaign))) continue;
    const grossCents = Math.round(Number(first.order_total) * 100);
    const approved = first.approved_amount_cents ?? first.amount_cents;
    if (!Number.isSafeInteger(grossCents) || grossCents <= 0 || !Number.isSafeInteger(approved) || approved < grossCents) continue;
    if (first.amount_breakdown) {
      try {
        assertPaymentAmount(first.amount_breakdown, approved, "BRL");
        if (orderTotalCents(first.amount_breakdown, approved) !== grossCents) continue;
      } catch { continue; }
    } else if (approved !== grossCents) continue;
    const refundedCents = first.payment_status === "refunded" ? grossCents : Number(first.refund);
    if (!Number.isSafeInteger(refundedCents) || refundedCents < 0 || refundedCents > grossCents) continue;
    orders.push({orderId:first.order_id, paidAt:first.paid_at.toISOString(), grossCents, refundedCents, netCents:grossCents-refundedCents});
    totalCents += grossCents-refundedCents;
  }
  if (!orders.length || !Number.isSafeInteger(totalCents)) return null;
  return { currency:"BRL", windowHours:168, firstPaidAt:orders[0].paidAt,
    lastPaidAt:orders[orders.length-1].paidAt, totalCents, orders };
}
