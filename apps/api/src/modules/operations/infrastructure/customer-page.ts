import { Prisma } from "@prisma/client";
import { customerContacts } from "../../marketing/customers.public-api.js";
import type {
  CustomerPageRequest,
  DirectoryPage,
} from "../domain/ports/customer-directory.js";

type Result = {
  total: number;
  id: string | null;
  buyer: string | null;
  name: string | null;
  email: string | null;
  phone: string | null;
  first_seen: Date;
  last_seen: Date;
};

export async function customerPage(
  db: Prisma.TransactionClient,
  q: CustomerPageRequest
): Promise<DirectoryPage> {
  const column = {
    name: Prisma.sql`lower(name)`,
    email: Prisma.sql`lower(email)`,
    lastSeen: Prisma.sql`last_seen`,
  }[q.sort];
  const order = Prisma.sql`${column} ${
    q.dir === "asc" ? Prisma.sql`ASC` : Prisma.sql`DESC`
  } NULLS LAST, id`;
  const digits = /^[+() .0-9-]+$/.test(q.term) ? q.term.replace(/\D/g, "") : "";
  const result = await db.$queryRaw<Result[]>(Prisma.sql`
    WITH buyers AS (
      SELECT DISTINCT ON (global_user_id) global_user_id, customer,
        MIN(created_at) OVER (PARTITION BY global_user_id) AT TIME ZONE 'UTC' AS first_seen,
        updated_at AT TIME ZONE 'UTC' AS last_seen,
        CASE WHEN ${q.allowPhone} AND customer->'phone_verified'='true'::jsonb
          THEN regexp_replace(customer->>'phone','[^0-9]','','g') END AS phone
      FROM checkout_sessions WHERE merchant_id=${q.merchantId}
      ORDER BY global_user_id,updated_at DESC,session_id DESC
    ), contacts AS (${customerContacts(q.merchantId, q.allowPhone)}),
    combined AS (
      SELECT encode(sha256(convert_to(jsonb_build_array(${
        q.merchantId
      }::text,b.global_user_id,
          CASE WHEN b.global_user_id IS NULL THEN c.contact_id END)::text,'UTF8')),'hex') AS id,
        b.global_user_id AS buyer,coalesce(b.customer->>'fullName',c.name) AS name,
        coalesce(b.customer->>'email',c.email) AS email,
        CASE WHEN b.phone IS DISTINCT FROM c.phone AND b.phone IS NOT NULL AND c.phone IS NOT NULL
          THEN NULL ELSE coalesce(c.phone,b.phone) END AS candidate,
        least(b.first_seen,c.first_seen) AS first_seen,greatest(b.last_seen,c.last_seen) AS last_seen
      FROM buyers b FULL JOIN contacts c ON b.global_user_id=c.account_id
    ), authorized AS (
      SELECT *,CASE WHEN candidate ~ '^[1-9][0-9]{7,14}$' AND count(*) OVER(PARTITION BY candidate)=1
        THEN candidate END AS phone FROM combined
    ), filtered AS (
      SELECT id,buyer,name,email,phone,first_seen,last_seen FROM authorized WHERE TRUE
        ${q.from ? Prisma.sql`AND last_seen >= ${q.from}` : Prisma.empty}
        ${q.until ? Prisma.sql`AND last_seen < ${q.until}` : Prisma.empty}
        ${q.id ? Prisma.sql`AND id = ${q.id}` : Prisma.empty}
        ${
          q.term
            ? Prisma.sql`AND (strpos(lower(name),lower(${q.term}))>0
          OR strpos(lower(email),lower(${q.term}))>0
          OR (${digits} <> '' AND strpos(phone,${digits})>0))`
            : Prisma.empty
        }
    )
    SELECT * FROM (SELECT count(*)::int AS total FROM filtered) totals
    LEFT JOIN (SELECT * FROM filtered ORDER BY ${order} LIMIT ${
    q.limit
  } OFFSET ${q.offset}) page ON true
    ORDER BY ${order}`);
  return {
    total: result[0].total,
    rows: result.flatMap((row) =>
      row.id
        ? [
            {
              id: row.id,
              buyerId: row.buyer,
              firstSeenAt: row.first_seen.toISOString(),
              lastSeenAt: row.last_seen.toISOString(),
              profile: {
                full_name: row.name,
                email: row.email,
                ...(row.phone ? { phone: row.phone } : {}),
              },
            },
          ]
        : []
    ),
  };
}
