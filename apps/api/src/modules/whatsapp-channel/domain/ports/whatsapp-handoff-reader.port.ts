import type { Prisma, WhatsAppChannelConfig, WhatsAppSession } from "@prisma/client";
import type { HandoffScope, HandoffState } from "../services/whatsapp-handoff-state.js";

export const WHATSAPP_HANDOFF_READER = Symbol("WhatsAppHandoffReader");
export interface WhatsAppHandoffReader {
  readLocked(tx: Prisma.TransactionClient, scope: HandoffScope): Promise<{
    session: WhatsAppSession;
    config: WhatsAppChannelConfig;
    binding: HandoffState | null;
  }>;
}
