import type { PrismaClient } from "@prisma/client";

export async function intentSummary(
  db: PrismaClient,
  merchantId: string,
  days: number,
  now = new Date()
) {
  const from = new Date(now.getTime() - days * 86400000);
  const rows = await db.$queryRaw<
    Array<{ group: string; label: string; count: number }>
  >`
 WITH scoped AS (
 SELECT r.primary_intent, r.urgency, r.category_focus, r.behavioral_signals_json AS signals
 FROM customer_intent_records r JOIN buyer_intent_memory_consents c
 ON c.merchant_id=r.merchant_id AND c.global_user_id=r.global_user_id
 WHERE r.merchant_id=${merchantId} AND r.generated_at>=${from} AND r.generated_at<=${now}
 AND c.opted_in AND c.expires_at>${now}
 ), categories AS (
 SELECT 'interests' AS "group", left(trim(category),80) AS label,count(*)::int AS count FROM scoped
 CROSS JOIN LATERAL unnest(category_focus) category WHERE trim(category)<>''
 GROUP BY 2 ORDER BY count DESC,label LIMIT 8
 )
 SELECT * FROM categories
 UNION ALL SELECT 'intent',primary_intent,count(*)::int FROM scoped GROUP BY primary_intent
 UNION ALL SELECT 'urgency',urgency,count(*)::int FROM scoped GROUP BY urgency
 UNION ALL SELECT 'behavior',k,count(*)::int FROM scoped
 CROSS JOIN LATERAL jsonb_each(CASE WHEN jsonb_typeof(signals)='object' THEN signals ELSE '{}'::jsonb END) AS entry(k,v)
 WHERE k IN ('items_viewed','comparisons_made','objections_raised','checkout_stage_reached')
 AND jsonb_typeof(v)='number' AND v > '0'::jsonb GROUP BY k
 `;
  const group = (name: string) =>
    rows
      .filter((r) => r.group === name)
      .map(({ label, count }) => ({ label, count }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  return {
    from: from.toISOString(),
    to: now.toISOString(),
    days,
    intent: group("intent"),
    interests: group("interests"),
    behavior: group("behavior"),
    urgency: group("urgency"),
  };
}
