import { Inject, Injectable } from "@nestjs/common";
import type { PrismaClient } from "@prisma/client";
import { PRISMA_CLIENT } from "../../../../shared/persistence/persistence.module.js";
import { CampaignContactConsentService } from "../../../campaign-consent/campaign-contact-consent.service.js";

type Channel = "whatsapp" | "email";

@Injectable()
export class RecoveryTestRecipientService {
  constructor(
    @Inject(PRISMA_CLIENT) private readonly prisma: PrismaClient,
    private readonly consent: CampaignContactConsentService,
  ) {}

  // Even a test contains a real recovery URL. Scope the destination to the same
  // checkout and the current verified identity. Never trust a submitted account ID.
  async allowed(merchantId: string, sessionId: string, channel: Channel, address?: string): Promise<boolean> {
    if (!merchantId || !sessionId || !address) return false;
    const phone = channel === "whatsapp" && /^\+?[1-9]\d{7,14}$/.test(address) ? address.replace(/^\+/, "") : null;
    const email = channel === "email" && /^[^\s@,;<>]+@[^\s@,;<>]+$/.test(address) ? address : null;
    if (!phone && !email) return false;
    const rows = await this.prisma.$queryRaw<Array<{ account: string }>>`
      SELECT c.global_user_id AS account FROM checkout_sessions c
      JOIN buyer_accounts b ON b.global_user_id = c.global_user_id
      WHERE c.merchant_id = ${merchantId} AND c.session_id = ${sessionId}
        AND (b.email = ${email} OR EXISTS (SELECT 1 FROM buyer_verified_phones v
          WHERE v.buyer_id = c.global_user_id AND v.phone = ${phone}))
        AND NOT EXISTS (SELECT 1 FROM completed_orders o WHERE o.merchant_id = c.merchant_id AND o.session_id = c.session_id)
        AND NOT EXISTS (SELECT 1 FROM payment_intents p WHERE p.merchant_id = c.merchant_id
          AND p.session_id = c.session_id AND p.status = 'approved')
      LIMIT 2`;
    if (rows.length !== 1) return false;
    return this.consent.canContact({ merchantId, globalUserId: rows[0].account, channel });
  }
}
