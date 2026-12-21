import type { renewalNotice } from "../whatsapp-renewal.js";

export const WHATSAPP_RENEWAL = Symbol("WHATSAPP_RENEWAL");
export type RenewalCandidate = { id: string; merchantId: string; deadline: string };
export type RenewalNotice = NonNullable<ReturnType<typeof renewalNotice>>;

export interface WhatsAppRenewalPort {
  candidates(now: Date, after: string): Promise<RenewalCandidate[]>;
  claim(row: RenewalCandidate, notice: RenewalNotice, now: Date): Promise<{ email: string; shop: string } | undefined>;
  settle(merchantId: string, noticeId: string, claim: Date, sent: boolean): Promise<void>;
}
