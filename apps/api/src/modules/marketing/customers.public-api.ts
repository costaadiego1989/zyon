import { Prisma } from "@prisma/client";

// Composable read model. Keep consent, conversation history and private identity keys here.
export function customerContacts(merchantId: string, allowPhone: boolean) {
  return Prisma.sql`
    SELECT id::text AS contact_id, account_id, data->>'name' AS name, data->>'email' AS email,
      CASE WHEN ${allowPhone} AND phone ~ '^[1-9][0-9]{7,14}$' AND phone = data->>'phone'
        THEN phone END AS phone,
      (data->>'firstSeenAt')::timestamptz AS first_seen, updated_at AS last_seen
    FROM marketing_contacts
    WHERE merchant_id = ${merchantId} AND data->>'mergedInto' IS NULL
      AND account_id IS NOT DISTINCT FROM (data->>'accountId')
      AND ((account_id IS NOT NULL AND identity_key = 'account:' || account_id)
        OR (account_id IS NULL AND data->'channels' @> '["whatsapp"]'::jsonb
          AND identity_key = 'phone:' || encode(sha256(convert_to(phone,'UTF8')), 'hex')))
  `;
}
