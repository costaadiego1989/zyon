import { DashboardHttpError } from "../../api/http/error.js";
import type { ConversationApi, ConversationContext } from "./conversation-types.js";

/** A denied private profile may still be an authenticated Staff support actor.
 * The server context supplies identity; this never fabricates a merchant profile. */
export async function resolveStaffConversationContext(
  profileError: unknown,
  api: Pick<ConversationApi, "getWhatsAppConversationContext">,
): Promise<ConversationContext | null> {
  if (!(profileError instanceof DashboardHttpError) || profileError.status !== 403) return null;
  try {
    const context = await api.getWhatsAppConversationContext();
    if (context?.role !== "STAFF" || typeof context.merchant_id !== "string" || !context.merchant_id.trim()
      || typeof context.user_id !== "string" || !context.user_id.trim()) return null;
    return { merchant_id: context.merchant_id, user_id: context.user_id, role: "STAFF" };
  } catch { return null; }
}

/** A successful minimal Staff profile still enters only the conversation host.
 * Bind both canonical context IDs to the verified normalized session profile. */
export async function resolveStaffProfileConversationContext(
  profile: { role?: unknown; id?: unknown; user_id?: unknown },
  api: Pick<ConversationApi, "getWhatsAppConversationContext">,
): Promise<ConversationContext | null> {
  if (profile.role !== "STAFF" || typeof profile.id !== "string" || !profile.id.trim()
    || typeof profile.user_id !== "string" || !profile.user_id.trim()) return null;
  try {
    const context = await api.getWhatsAppConversationContext();
    if (context?.role !== "STAFF" || context.merchant_id !== profile.id || context.user_id !== profile.user_id) return null;
    return { merchant_id: context.merchant_id, user_id: context.user_id, role: "STAFF" };
  } catch { return null; }
}
