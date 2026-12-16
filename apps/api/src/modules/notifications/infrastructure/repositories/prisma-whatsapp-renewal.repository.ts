import { Inject, Injectable } from "@nestjs/common";
import type { PrismaClient } from "@prisma/client";
import { PRISMA_CLIENT } from "../../../../shared/persistence/persistence.module.js";
import type { renewalNotice } from "../../domain/whatsapp-renewal.js";

type Notice = NonNullable<ReturnType<typeof renewalNotice>>;
type Candidate = { id: string; merchantId: string; deadline: string };

@Injectable()
export class PrismaWhatsAppRenewalRepository {
  constructor(@Inject(PRISMA_CLIENT) private readonly prisma: PrismaClient) {}

  // Project the ISO deadline only. Authorization material never leaves the channel.
  async candidates(now: Date, after: string) {
    const until = new Date(now.getTime() + 7 * 86400_000).toISOString();
    return this.prisma.$queryRaw<Candidate[]>`
      SELECT id, merchant_id AS "merchantId", credentials->>'tokenExpiresAt' AS deadline
      FROM whatsapp_channel_configs
      WHERE provider='META_CLOUD' AND status='ACTIVE' AND id > ${after}
        AND credentials->>'tokenExpiresAt' <= ${until}
      ORDER BY id LIMIT 100`;
  }

  // One inbox notice and one provider idempotency key per authorization deadline and stage.
  // Claim before network IO. A crashed worker can be retried inside the provider dedup window.
  async claim(row: Candidate, notice: Notice, now: Date) {
    const metadata = JSON.stringify({ expiresAt: notice.expiresAt, stage: notice.stage,
      state: "sending", attempts: 1, claimedAt: now.toISOString() });
    const stale = new Date(now.getTime() - 10 * 60_000).toISOString();
    const earliest = new Date(now.getTime() - 23 * 3600_000);
    const [recipient] = await this.prisma.$queryRaw<Array<{ email: string; shop: string }>>`
      WITH eligible AS (
        SELECT c.merchant_id, m.name AS shop, owner.email
        FROM whatsapp_channel_configs c JOIN merchants m ON m.id = c.merchant_id
        JOIN LATERAL (
          SELECT email FROM merchant_users WHERE merchant_id=c.merchant_id AND disabled_at IS NULL
            AND role IN ('owner','OWNER') ORDER BY created_at, id LIMIT 1
        ) owner ON true
        WHERE c.id=${row.id} AND c.merchant_id=${row.merchantId}
          AND c.provider='META_CLOUD' AND c.status='ACTIVE'
          AND c.credentials->>'tokenExpiresAt'=${notice.expiresAt}
      ), claimed AS (
        INSERT INTO merchant_notifications AS n (id,merchant_id,type,title,body,metadata,created_at)
        SELECT ${notice.id},merchant_id,'whatsapp_authorization',${notice.title},${notice.body},${metadata}::jsonb,${now}
        FROM eligible
        ON CONFLICT (id) DO UPDATE SET metadata=EXCLUDED.metadata ||
          jsonb_build_object('attempts',(n.metadata->>'attempts')::int + 1)
        WHERE n.merchant_id=EXCLUDED.merchant_id AND n.type='whatsapp_authorization'
          AND n.metadata->>'state' IN ('sending','retry') AND n.metadata->>'claimedAt' <= ${stale}
          AND (n.metadata->>'attempts')::int < 5 AND n.created_at >= ${earliest}
        RETURNING merchant_id
      )
      SELECT eligible.email,eligible.shop FROM eligible JOIN claimed USING (merchant_id)`;
    return recipient;
  }

  async settle(merchantId: string, noticeId: string, claim: Date, sent: boolean) {
    const state = sent ? "accepted" : "retry";
    await this.prisma.$executeRaw`
      UPDATE merchant_notifications SET metadata=metadata || jsonb_build_object('state',${state}::text)
      WHERE merchant_id=${merchantId} AND id=${noticeId} AND type='whatsapp_authorization'
        AND metadata->>'claimedAt'=${claim.toISOString()} AND metadata->>'state'='sending'`;
  }
}
