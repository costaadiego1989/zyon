import type { Prisma } from "@prisma/client";
import { CHECKOUT_TRIGGER_THRESHOLD } from "../../domain/services/checkout-abandonment.service.js";

export interface CheckoutFacts {
  id: string;
  registered: boolean;
  shipping: Date | null;
  coupon: Date | null;
  failed: Date | null;
  device: string | null;
  payment: string | null;
  returning: boolean;
  recoverable: boolean;
}

/** Read the scanner's commercial gates without loading contact details or invoking delivery.
 * Checkout dates without a zone are UTC. Cart removals leave items, clearing removes the last one. */
export async function journeyCheckoutFacts(
  tx: Prisma.TransactionClient, merchantId: string, ids: string[], from: Date, now: Date, compareBuyers: boolean,
) {
  if (!ids.length) return new Map<string, CheckoutFacts>();
  const rows = await tx.$queryRaw<CheckoutFacts[]>`
    WITH sessions AS (
      SELECT b.journey_id, c.merchant_id, c.session_id, c.updated_at, c.created_at, c.payment_method,
        c.global_user_id, c.trigger_agent, c.abandonment_score, c.cart,
        COALESCE(NULLIF(c.cart->>'cart_ref', ''), c.session_id) AS cart_id
      FROM sales_journey_bindings b JOIN checkout_sessions c USING(merchant_id, session_id)
      WHERE b.merchant_id = ${merchantId} AND b.session_kind IN ('checkout','cart')
        AND b.journey_id = ANY(${ids}::text[])
    ), events AS (
      SELECT c.journey_id, bool_or(e.event_name = 'auth_registration_completed') AS registered,
        min(e.occurred_at) FILTER (WHERE e.event_name IN ('shipping_calculated','shipping_option_selected')) AS shipping,
        min(e.occurred_at) FILTER (WHERE e.event_name = 'coupon_applied') AS coupon,
        min(e.occurred_at) FILTER (WHERE e.event_name = 'payment_failed') AS failed,
        (array_agg(e.metadata->>'device' ORDER BY e.occurred_at DESC, e.id DESC)
          FILTER (WHERE e.metadata->>'device' IN ('mobile','desktop','tablet')))[1] AS device,
        (array_agg(e.metadata->>'payment_method' ORDER BY e.occurred_at DESC, e.id DESC)
          FILTER (WHERE e.metadata->>'payment_method' IN ('pix','card','credit_card','boleto','crypto')))[1] AS payment
      FROM sessions c JOIN checkout_events e USING(merchant_id,session_id)
      GROUP BY c.journey_id
    ), previous AS (
      SELECT DISTINCT global_user_id FROM checkout_sessions WHERE merchant_id = ${merchantId}
        AND created_at < (${from}::timestamptz AT TIME ZONE 'UTC') AND ${compareBuyers}
    ), buyers AS (
      SELECT c.journey_id, bool_or(p.global_user_id IS NOT NULL) AS returning,
        (array_agg(c.payment_method ORDER BY c.updated_at DESC, c.session_id DESC)
          FILTER (WHERE c.payment_method IS NOT NULL))[1] AS payment
      FROM sessions c LEFT JOIN previous p USING(global_user_id) GROUP BY c.journey_id
    ), candidates AS (
      SELECT c.*, row_number() OVER (PARTITION BY c.journey_id ORDER BY c.created_at DESC,c.session_id DESC) AS owner
      FROM sessions c
    ), eligible AS (
      SELECT c.journey_id FROM candidates c
      LEFT JOIN storefront_carts s ON s.merchant_id = c.merchant_id AND s.session_id = c.cart_id
      LEFT JOIN checkout_settings prefs ON prefs.merchant_id = c.merchant_id
      CROSS JOIN (SELECT ${now}::timestamptz AT TIME ZONE 'UTC' AS current_utc) clock
      WHERE c.owner = 1 AND c.trigger_agent AND c.abandonment_score >= ${CHECKOUT_TRIGGER_THRESHOLD}
        AND c.abandonment_score < 'Infinity'::float8 AND c.global_user_id <> ''
        AND c.updated_at BETWEEN current_utc - interval '72 hours' AND current_utc - interval '5 minutes'
        AND jsonb_typeof(c.cart->'items') = 'array' AND c.cart->'items' <> '[]'::jsonb
        AND CASE WHEN s.id IS NOT NULL
          THEN s.expires_at > current_utc AND jsonb_typeof(s.items) = 'array' AND s.items <> '[]'::jsonb
          ELSE (SELECT ev.stage FROM sales_journey_events ev
            WHERE ev.merchant_id = c.merchant_id AND ev.session_kind = 'cart' AND ev.session_id = c.cart_id
              AND ev.revision = 0 AND ev.stage IN ('cart_added','cart_removed','cart_cleared')
            ORDER BY ev.occurred_at DESC, ev.sequence DESC LIMIT 1) IN ('cart_added','cart_removed') END
        AND EXISTS (SELECT 1 FROM checkout_events e WHERE e.merchant_id = c.merchant_id AND e.session_id = c.session_id)
        AND NOT EXISTS (SELECT 1 FROM recovery_attempts a WHERE a.merchant_id = c.merchant_id AND a.session_id = c.session_id)
        AND NOT EXISTS (SELECT 1 FROM completed_orders o WHERE o.merchant_id = c.merchant_id AND o.session_id = c.session_id)
        AND NOT EXISTS (SELECT 1 FROM payment_intents p WHERE p.merchant_id = c.merchant_id
          AND p.session_id = c.session_id AND p.status = 'approved')
        AND NOT EXISTS (
          SELECT 1 FROM whatsapp_sessions w WHERE w.merchant_id = c.merchant_id AND
            (w.checkout_session_id = c.session_id OR (left(w.device_id,11) = 'META_CLOUD:'
              AND w.conversation_state->>'conversationId' = c.session_id))
          AND (w.status <> 'active' OR (w.checkout_session_id IS NULL AND s.id IS NULL)
            OR w.checkout_session_id <> c.session_id
            OR w.last_activity_at > current_utc - interval '1 second' * GREATEST(300,
              CASE WHEN jsonb_typeof(prefs.intervention_policy->'idleSeconds') = 'number'
                AND prefs.intervention_policy->>'idleSeconds' ~ '^[0-9]{1,4}$'
                THEN CASE WHEN (prefs.intervention_policy->>'idleSeconds')::int BETWEEN 10 AND 3600
                  THEN (prefs.intervention_policy->>'idleSeconds')::int END END)
            OR (left(w.device_id,11) = 'META_CLOUD:' AND EXISTS (
              SELECT 1 FROM whatsapp_webhook_inbox i WHERE i.merchant_id = w.merchant_id
                AND i.status IN ('pending','processing','blocked') AND i.stream_key = encode(sha256(convert_to(
                  '[' || to_json(w.merchant_id)::text || ',' || to_json(substring(w.device_id FROM 12))::text ||
                  ',"message",' || to_json(regexp_replace(w.buyer_phone, '[^0-9]', '', 'g'))::text || ']', 'UTF8')), 'hex')
            )))
        )
    )
    SELECT b.journey_id AS id, b.returning, coalesce(e.registered,false) AS registered,
      e.shipping, e.coupon, e.failed, e.device, coalesce(b.payment,e.payment) AS payment,
      eligible.journey_id IS NOT NULL AS recoverable
    FROM buyers b LEFT JOIN events e USING(journey_id) LEFT JOIN eligible USING(journey_id)
  `;
  return new Map(rows.map(row => [row.id, row]));
}
