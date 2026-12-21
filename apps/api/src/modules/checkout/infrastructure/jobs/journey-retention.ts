import type { PrismaClient } from "@prisma/client";
import { resolve, type JourneySession } from "../../domain/services/journey-link.js";

export class JourneyRetention {
  constructor(private readonly db: PrismaClient) {}

  async forget(session: JourneySession): Promise<{ removed: number }> {
    const { merchantId, sessionKind, sessionId, revision } = session;
    resolve(merchantId, [session]);
    const [result] = await this.db.$queryRaw<{ removed: number }[]>
      `SELECT forget_sales_journey_source(${merchantId}, ${sessionKind}, ${sessionId}, ${revision}::int) AS removed`;
    return { removed: result.removed };
  }

  async expire(now: Date): Promise<{ removed: number }> {
    let removed = 0;
    for (;;) {
      const rows = await this.db.$queryRaw<JourneySession[]>`
        SELECT merchant_id AS "merchantId", session_kind AS "sessionKind", session_id AS "sessionId", revision
        FROM (
          SELECT merchant_id, session_kind, session_id, revision FROM sales_journey_events WHERE expires_at <= ${now}
          UNION
          SELECT e.merchant_id, e.session_kind, e.session_id, e.revision
          FROM storefront_carts c JOIN sales_journey_events e
            ON e.merchant_id = c.merchant_id AND e.session_kind = 'cart' AND e.session_id = c.session_id
          WHERE c.expires_at <= (${now}::timestamptz AT TIME ZONE 'UTC')
          UNION
          SELECT e.merchant_id, e.parent_kind, e.parent_session_id, e.parent_revision
          FROM storefront_carts c JOIN sales_journey_events e
            ON e.merchant_id = c.merchant_id AND e.parent_kind = 'cart' AND e.parent_session_id = c.session_id
          WHERE c.expires_at <= (${now}::timestamptz AT TIME ZONE 'UTC')
        ) expired LIMIT 50`;
      for (const row of rows) removed += (await this.forget(row)).removed;
      if (rows.length < 50) return { removed };
    }
  }
}
