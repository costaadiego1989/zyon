import type { PrismaClient } from "@prisma/client";
import { decryptPii } from "../../../../shared/crypto/pii-cipher.service.js";
import { RECOVERY_FLOW_TOKEN } from "../../../../shared/whatsapp/recovery-cart-flow.js";
import { recoveryProducts, recoveryProductSummary } from "../../domain/recovery-visual.js";
import { normalizeRecoveryRecipient } from "../../domain/services/recovery-whatsapp-policy.js";
import type { RecoveryMessageSnapshot } from "../../../cart-recovery/infrastructure/recovery-message-journal.js";
import type { WhatsAppInboxClaim } from "../../../whatsapp-channel/domain/ports/whatsapp-webhook-inbox.port.js";

export async function boundCart(db: PrismaClient, merchantId: string, configId: string, recipient: string,
  id: string, step: number, activeSession?: string) {
  const phone = normalizeRecoveryRecipient(recipient);
  if (!phone || !configId || ![0,1,2].includes(step)) return;
  const select = { sessionId: true };
  const attempt = step === 0
    ? await db.recoveryAttempt.findFirst({where:{merchantId,id},select})
    : await db.recoveryFollowUp.findFirst({where:{merchantId,id,step},select});
  if (!attempt) return;
  const scope = { merchantId, sessionId: attempt.sessionId };
  const checkout = await db.checkoutSession.findFirst({where:scope,select:{cart:true,conversationId:true}});
  if (!checkout || await db.completedOrder.findFirst({where:scope,select:{id:true}})) return;
  if (await db.paymentIntent.findFirst({where:{...scope,status:{in:["approved","refunded","chargeback_won","chargeback_lost"]}},select:{id:true}})) return;
  const ref = (checkout.cart as {cart_ref?:unknown} | null)?.cart_ref;
  const refs = [scope.sessionId,checkout.conversationId,typeof ref === "string" ? ref : ""].filter(Boolean);
  const session = await db.whatsAppSession.findFirst({
    where: {merchantId,deviceId:"META_CLOUD:"+configId,buyerPhone:phone.slice(1),status:"active",...(activeSession ? {id:activeSession} : {})},
    select: {checkoutSessionId:true,conversationState:true},
  });
  const conversation = (session?.conversationState as { conversationId?:unknown } | null)?.conversationId;
  if (!session || typeof conversation !== "string" || !conversation) return;
  if (session.checkoutSessionId ? session.checkoutSessionId !== scope.sessionId : !refs.includes(conversation)) return;
  if (typeof ref === "string" && ref && ref !== conversation && ref !== scope.sessionId) return;
  const products = recoveryProducts(checkout.cart);
  if (!products) return;
  return { conversation, ...recoveryProductSummary(products) };
}

// The only allowed completion refreshes the current cart. No checkout,
// customer field, discount, price or order ID is taken from the Flow payload.
export async function authorizedCartReply(db: PrismaClient, claim: WhatsAppInboxClaim, token: string,
  phone: string, session: string, conversation: string) {
  const payload = claim.payload;
  if (!RECOVERY_FLOW_TOKEN.test(token) || claim.kind !== "message" || !claim.leaseToken
      || !payload || !("fromNumber" in payload) || payload.ignored || !payload.providerTimestampVerified
      || payload.merchantId !== claim.merchantId || payload.deviceId !== claim.deviceId
      || claim.deviceId !== "META_CLOUD:" + claim.configId || payload.fromNumber !== phone
      || payload.authenticatedAccount?.provider !== "META_CLOUD"
      || payload.flowResponse?.flow_token !== token || payload.flowResponse?.action !== "review_cart") return false;
  const merchantId = claim.merchantId;
  const row = await db.recoveryMessage.findFirst({
    where: { merchantId, id:token.slice(4), configId:claim.configId, channel:"whatsapp_template",
      status:{in:["accepted","delivered","read"]}, providerMessageId:{not:null},
      createdAt:{gte:new Date(Date.now() - 7*86400_000),lte:new Date()} },
    select:{snapshot:true,correlationId:true,providerMessageId:true},
  });
  if (!row || (payload.replyToProviderMessageId && payload.replyToProviderMessageId !== row.providerMessageId)) return false;
  const snapshot = JSON.parse(decryptPii(row.snapshot)) as RecoveryMessageSnapshot;
  if (!snapshot.template?.match(/_cart(?:_img)?_v1$/) || snapshot.step === undefined
      || snapshot.providerAccountId !== payload.authenticatedAccount.accountId
      || snapshot.recipient !== normalizeRecoveryRecipient(phone.startsWith("+") ? phone : "+"+phone)) return false;
  const binding = await boundCart(db,merchantId,claim.configId,snapshot.recipient,row.correlationId,snapshot.step,session);
  return !!binding && binding.conversation === conversation;
}
