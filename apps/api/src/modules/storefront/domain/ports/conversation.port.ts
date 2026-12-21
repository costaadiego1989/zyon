import type { ConversationBlock } from "../types/conversation-block.js";
import type { BusinessAnswerAdmission } from "../../../knowledge-base/application/services/knowledge-response-audit.service.js";

import type { StorefrontServiceBookingFactory } from "./service-booking-tools.port.js";
import type { ConversationInteractionKind, NativeConversationHistoryEntry } from "../../../../shared/contracts/conversation-interaction.js";

/** In-process channel context. Never part of buyer JSON or a model tool. */
export interface StorefrontInteractionContext {
  merchantId: string;
  conversationId: string;
  history: NativeConversationHistoryEntry[];
  capture(kind: ConversationInteractionKind, message: string): void;
}

export interface MerchantPolicy {
  maxDiscountPercent?: number;
  allowFreeShipping?: boolean;
  allowShippingDiscount?: boolean;
  allowStackDiscountAndFreeShipping?: boolean;
  freeShippingMinCartValue?: number;
  maxPartialShippingDiscount?: number;
  offerExpirationMinutes?: number;
}

export interface BuyerContext {
  globalUserId: string;
  name?: string;
  phone?: string;
  email?: string;
}

export interface OneBuyClickConversationContext {
  enabled: boolean;
  status: "idle" | "resolving" | "awaiting_choice" | "ready_for_payment" | "handed_off" | "paused" | "failed" | "completed";
  shippingPreference: "fastest" | "cheapest";
  paymentPreference: "pix" | "card";
}

export interface StorefrontConversationInput {
  userMessage: string;
  cartId?: string;
  merchantId: string;
  sessionId: string;
  history: NativeConversationHistoryEntry[];
  /** Bounded attachment analysis. Never contains the original image/blob. */
  attachmentContext?: string;
  merchantName?: string;
  storeCategory: string;
  storeSettings?: Record<string, any>;
  agentIdentity?: { agentName?: string; persona?: string; tone?: string; greeting?: string; language?: string };
  merchantPolicy?: MerchantPolicy;
  advancedRules?: string[];
  experimentSystemPrompt?: string;
  buyerContext?: BuyerContext;
  oneBuyClick?: OneBuyClickConversationContext;
  deviceType?: "mobile" | "tablet" | "desktop";
  /** Presentation selected by a server channel adapter, never a commerce permit. */
  messageFormat?: "whatsapp";
  uiAction?: import("../types/storefront-ui-action.js").StorefrontUiAction;
}

export interface StorefrontConversationOutput {
  interactionKind?: ConversationInteractionKind;
  message: string;
  blocks: ConversationBlock[];
  cartId?: string;
  suggestedNext?: string[];
}

/** Server-owned deferred IO, not a JSON input or a browser-supplied permit. */
export type StorefrontDeferredContext = () => Promise<{
  attachmentContext?: string;
  oneBuyClick?: OneBuyClickConversationContext;
}>;

export type NudgeTrigger = "idle_30_seconds" | "exit_intent_detected";

export interface NudgeCopyInput {
  idleChannel?: "storefront" | "whatsapp";
  reviewRequestId?: string;
  merchantId: string;
  trigger: NudgeTrigger;
  stage?: "cart" | "browsing";
  experimentSystemPrompt?: string;
  agentTone?: string;
  availableOffers: string[];
  fallback: string;
}
export interface ReviewedNudgeCopy {
  schemaVersion: 1; merchantId: string; requestId: string; reviewId: string; message: string; offerIndex: number | null;
}

export const STOREFRONT_CONVERSATION_PORT = Symbol("StorefrontConversationPort");
/** Per-call server-only handoff; never accepted in browser JSON or model tools. */
export type StorefrontKnowledgeCapture = (admission: BusinessAnswerAdmission, serverContext?: "services") => void;

export interface StorefrontConversationPort {
  /** Server channel only, after a confirmed add; not a model tool or write grant. */
  postCartSuggestions?(scope: { merchantId: string; cartId: string; addedVariantId: string }): Promise<Extract<ConversationBlock, { type: "cross_sell" }> | undefined>;
  reply(input: StorefrontConversationInput, deferredContext?: StorefrontDeferredContext, captureKnowledge?: StorefrontKnowledgeCapture, serviceBooking?: StorefrontServiceBookingFactory): Promise<StorefrontConversationOutput>;
  generateNudge(input: NudgeCopyInput): Promise<ReviewedNudgeCopy | string>;
}
