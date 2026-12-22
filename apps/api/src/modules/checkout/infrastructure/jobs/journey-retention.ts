import type { PrismaClient } from "@prisma/client";
import { lockJourneyScope } from "../../../../shared/persistence/journey-event.js";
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

  private expireCart({ merchantId, sessionId, revision }: JourneySession, now: Date): Promise<number> {
    return this.db.$transaction(async tx => {
      // Recheck under the cart lock so a renewed cart cannot be removed by an old scan.
      const expired = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM storefront_carts WHERE merchant_id = ${merchantId} AND session_id = ${sessionId}
          AND expires_at <= (${now}::timestamptz AT TIME ZONE 'UTC') FOR UPDATE`;
      if (!expired.length) return 0;
      await lockJourneyScope(tx, merchantId, "exclusive");
      // The purchase and its attribution belong to the retained checkout. Detach
      // only the expired cart before purging its events and excluding redelivery.
      const detached = await tx.salesJourneyBinding.deleteMany({
        where: { merchantId, sessionKind: "cart", sessionId, revision,
          journey: { purchases: { some: { merchantId } } } },
      });
      if (detached.count) {
        await tx.salesJourneyBinding.updateMany({
          where: { merchantId, parentKind: "cart", parentSessionId: sessionId, parentRevision: revision },
          data: { parentKind: null, parentSessionId: null, parentRevision: null },
        });
      }
      const [result] = await tx.$queryRaw<{ removed: number }[]>
        `SELECT forget_sales_journey_source(${merchantId}, 'cart', ${sessionId}, ${revision}::int) AS removed`;
      return result.removed;
    });
  }

  async expire(now: Date): Promise<{ removed: number }> {
    let removed = 0;
    for (;;) {
      const rows = await this.db.$queryRaw<(JourneySession & { cartExpired: boolean })[]>`
        SELECT merchant_id AS "merchantId", session_kind AS "sessionKind", session_id AS "sessionId", revision, cart_expired AS "cartExpired"
        FROM (
          SELECT merchant_id, session_kind, session_id, revision, false AS cart_expired FROM sales_journey_events WHERE expires_at <= ${now}
          UNION
          SELECT e.merchant_id, e.session_kind, e.session_id, e.revision, true
          FROM storefront_carts c JOIN sales_journey_events e
            ON e.merchant_id = c.merchant_id AND e.session_kind = 'cart' AND e.session_id = c.session_id
          WHERE c.expires_at <= (${now}::timestamptz AT TIME ZONE 'UTC')
          UNION
          SELECT e.merchant_id, e.parent_kind, e.parent_session_id, e.parent_revision, true
          FROM storefront_carts c JOIN sales_journey_events e
            ON e.merchant_id = c.merchant_id AND e.parent_kind = 'cart' AND e.parent_session_id = c.session_id
          WHERE c.expires_at <= (${now}::timestamptz AT TIME ZONE 'UTC')
        ) expired LIMIT 50`;
      for (const row of rows) {
        removed += row.cartExpired ? await this.expireCart(row, now) : (await this.forget(row)).removed;
      }
      if (rows.length < 50) return { removed };
    }
  }
}
