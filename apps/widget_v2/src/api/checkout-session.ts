import type { ConversionAction, ConversionView } from "@zyon/shared-types";
import { CheckoutApiError } from "./checkout-api-error";
import type { ServiceBookingReadAccess, ServiceBookingAccess } from "./service-booking";
import { commercialNoticesSchema, normalCheckoutCrossSellHttpQuoteSchema, normalCheckoutCrossSellQuoteSchema, normalCheckoutCrossSellHttpAcceptanceSchema,
  normalCheckoutCrossSellHttpAcceptanceResponseSchema, type NormalCheckoutCrossSellHttpAcceptanceResponse,
  type NormalCheckoutCrossSellQuote, type NormalCheckoutCrossSellTargetSelection,
  type NormalCheckoutProductType,type NormalCheckoutFulfillmentStrategy } from "@zyon/contracts";
import type { CommercialNotice, CheckoutEditSection, SuggestedProduct as SharedSuggestedProduct } from "@zyon/shared-types";
import { normalizeRealtimeSdp, readRealtimeVoiceCall, type RealtimeVoiceCall } from "@zyon/shared-types";
import { ChatRecoveryRequired, PendingChatReference, chatReceipt, chatDisplayReference, parseChatState, type ChatState, type ChatDisplayReference } from "./chat-protocol";

/**
 * CheckoutSession — API client for /embed/* endpoints.
 * Zero hardcoded data. All state comes from server.
 */

export interface CheckoutSessionConfig {
  embedToken: string;
  merchantId: string;
  cartRef?: string;
  apiBaseUrl: string;
  embedApiBaseUrl?: string;
  globalUserId?: string;
  buyerAccessToken?: string;
  /** Obtains a continuation token for this exact storefront checkout. */
  onRefreshEmbedToken?: (previousEmbedToken: string) => Promise<string | null>;
  paymentRevision?: number;
}

export interface BrandConfig {
  trustBadges?: string[];
  name?: string;
  subtitle?: string;
  logoUrl?: string;
  accentColor?: string;
  secondaryColor?: string;
  backgroundColor?: string;
  textColor?: string;
  fontFamily?: string;
  fontDisplay?: string;
  borderColor?: string;
  borderRadius?: number;
  surfaceColor?: string;
  surfaceElevatedColor?: string;
  mutedTextColor?: string;
  successColor?: string;
  warningColor?: string;
  mode?: string;
  density?: string;
  backgroundImageUrl?: string;
  favicon?: string;
  agentAvatarUrl?: string;
  agentName?: string;
  agentGreeting?: string;
  stripeEnabled?: boolean;
  cryptoPaymentsEnabled?: boolean;
  cryptoPayments?: CryptoPaymentsConfig;
  logo_url?: string;
  accent_color?: string;
  theme?: BrandTheme;
}

export interface CryptoPaymentsConfig {
  token?: string;
  chain?: string;
  walletAddress?: string;
}

export interface BrandTheme {
  trustBadges?: string[];
  name?: string;
  logoUrl?: string;
  accentColor?: string;
  secondaryColor?: string;
  backgroundColor?: string;
  textColor?: string;
  fontFamily?: string;
  fontDisplay?: string;
  borderColor?: string;
  borderRadius?: number;
  surfaceColor?: string;
  surfaceElevatedColor?: string;
  mutedTextColor?: string;
  successColor?: string;
  warningColor?: string;
  mode?: string;
  density?: string;
  agentName?: string;
}

export interface AgentConfig {
  name?: string;
  greeting?: string;
  language?: string;
}

export interface BuyerConfig {
  name?: string;
  fullName?: string;
  email?: string;
  phone?: string;
  cpf?: string;
  isReturning?: boolean;
  purchaseCount?: number;
  address?: {
    zip?: string;
    street?: string;
    number?: string;
    complement?: string;
    neighborhood?: string;
    city?: string;
    state?: string;
  };
}

export interface CartItem {
  productType?:NormalCheckoutProductType;
  fulfillmentStrategy?:NormalCheckoutFulfillmentStrategy;
  sku: string;
  name: string;
  price: number;
  originalPrice?: number;
  price_cents?: number;
  quantity: number;
  imageUrl?: string;
  category?: string;
  variant?: string;
  variantLabel?: string;
}

export interface SuggestedProduct {
  option_groups?: SharedSuggestedProduct["option_groups"];
  suggestion_id?: string;
  sku: string;
  variant_id?: string;
  product_id?: string;
  name: string;
  unit_price: number;
  image_url?: string;
  in_stock?: boolean;
  display_mode?: string;
}

export interface CommercialNudge {
  kind: "coupon" | "progressive_discount" | "advanced_rule";
  title: string;
  message: string;
  badge?: string;
  couponCode?: string;
  ruleId?: string;
  discountPercent?: number;
}

export interface Experience {
  /** Server-authored benefit origin revision. */
  commercial_benefits_version?: number;
  shipping_mode?: "marketplace";
  commercial_notices?: CommercialNotice[];
  policies?: { privacyUrl?: string; termsUrl?: string; refundUrl?: string; shippingUrl?: string };
  items?: Array<{ sku: string; name: string; quantity: number; unit_price: number; original_unit_price?: number; image_url?: string; variant?: string; variant_label?: string;
    productType?:NormalCheckoutProductType;fulfillmentStrategy?:NormalCheckoutFulfillmentStrategy }>;
  totals?: { subtotal: number; shipping?: number; discount: number; cashback_cents?: number; service_fee?: number; total_to_pay?: number; total: number };
  shipping?: {
    carrier?: string;
    carrierKey?: string;
    method?: string;
    customerPrice?: number;
    deliveryDays?: number;
  };
  brand?: BrandConfig;
  agent?: AgentConfig;
  buyer?: BuyerConfig;
  customer?: BuyerConfig;
  cart?: { items: CartItem[] };
  stage?: string;
  copy?: { quick_replies?: string[] };
  stripeEnabled?: boolean;
  paymentMethods?: {
    pix: boolean;
    boleto: boolean;
    card: boolean;
    providers?: {
      pix?: "asaas" | "mercadopago" | "stripe";
      boleto?: "asaas" | "mercadopago" | "stripe";
      card?: "asaas" | "mercadopago" | "stripe";
    };
  };
  cryptoPaymentsEnabled?: boolean;
  cryptoPayments?: CryptoPaymentsConfig;
  suggestedProducts?: SuggestedProduct[];
  commercial_nudge?: CommercialNudge;
  applied_benefits?: Array<{ kind: "discount" | "shipping"; label: string; amount: number }>;
  rules?: { showBranding?: boolean; [key: string]: unknown };
}

export interface StartResponse {
  conversation_id?: string;
  chat_protocol?: "durable_v2";
  session_id: string;
  experience?: Experience;
  fiscal?: FiscalRecipientPreparation;
}

export interface FiscalRecipientPreparation { active: boolean; mode: "buyer" | "other"; fields: string[]; recipient: Record<string, unknown> }

export type CrossSellAcceptResponse = Exclude<NormalCheckoutCrossSellHttpAcceptanceResponse, { projection_status: "available" }>
  | (Omit<Extract<NormalCheckoutCrossSellHttpAcceptanceResponse, { projection_status: "available" }>, "experience"> & { experience: Experience });

export function commercialBenefitsVersionFromExperience(experience: Pick<Experience, "commercial_benefits_version"> | undefined): number | undefined {
  const version = experience?.commercial_benefits_version;
  if (version !== undefined && (!Number.isSafeInteger(version) || version < 0)) throw new Error("checkout_commercial_benefits_version_invalid");
  return version;
}

export function cartFromExperience(experience: Experience | undefined): { items: CartItem[]; total: number; discount: number; cashbackCents?: number; commercialBenefitsVersion?: number; serviceFee: number; totalToPay?: number; shipping?: { key: string; label: string; cost: number }; benefits?: Experience["applied_benefits"]; commercialNotices: CommercialNotice[] } {
  if (!experience?.items || !experience.totals) throw new Error("checkout_cart_snapshot_missing");
  const shipping = checkoutShippingFromExperience(experience.shipping);
  const notices = commercialNoticesSchema.safeParse(experience.commercial_notices);
  const commercialBenefitsVersion = commercialBenefitsVersionFromExperience(experience);
  return {
    commercialNotices: notices.success ? notices.data : [],
    items: experience.items.map(item => ({ sku: item.sku, name: item.name, quantity: item.quantity, price: item.unit_price, originalPrice: item.original_unit_price, imageUrl: item.image_url, variant: item.variant, variantLabel: item.variant_label,
      ...(item.productType===undefined?{}:{productType:item.productType}),...(item.fulfillmentStrategy===undefined?{}:{fulfillmentStrategy:item.fulfillmentStrategy}) })),
    total: experience.totals.subtotal,
    discount: experience.totals.discount,
    ...(commercialBenefitsVersion !== undefined ? { commercialBenefitsVersion } : {}),
    ...(experience.totals.cashback_cents !== undefined ? { cashbackCents: Number.isSafeInteger(experience.totals.cashback_cents) && experience.totals.cashback_cents >= 0 ? experience.totals.cashback_cents : 0 } : {}),
    serviceFee: typeof experience.totals.service_fee === "number" && Number.isFinite(experience.totals.service_fee) && experience.totals.service_fee >= 0
      ? experience.totals.service_fee
      : 0,
    totalToPay: typeof experience.totals.total_to_pay === "number" && Number.isFinite(experience.totals.total_to_pay) && experience.totals.total_to_pay >= 0
      ? experience.totals.total_to_pay
      : undefined,
    shipping,
    benefits: experience.applied_benefits,
  };
}

export function checkoutShippingFromExperience(shipping: Experience["shipping"]): { key: string; label: string; cost: number } | undefined {
  if (!shipping) return undefined;
  const cost = shipping.customerPrice;
  if (typeof cost !== "number" || !Number.isFinite(cost) || cost < 0) return undefined;

  const carrier = shipping.carrier?.trim();
  const method = shipping.method?.trim();
  const label = carrier && method && carrier !== method
    ? `${carrier} · ${method}`
    : method || carrier || "Entrega selecionada";

  return {
    key: shipping.carrierKey?.trim() || carrier || method || "selected_shipping",
    label,
    cost,
  };
}

export interface ChatBlock {
  type: string;
  data?: Record<string, unknown>;
  text?: string;
}

export interface ChatResponse {
  display_ref?: ChatDisplayReference;
  chat_request?: { message_id: string; status: "completed" };
  blocks?: ChatBlock[];
  quick_replies?: string[];
  message?: string;
  experience?: Partial<Experience>;
  stage?: string;
  missing_fields?: string[];
  expected_input_type?: string;
}

export type PixRecovery = "expired" | "cancelled" | "rejected";
export interface PaymentStatus {
  status: string;
  intent_id: string;
  method?: string;
  amount_cents?: number;
  checkout_status?: "pending" | "completed";
  pix_recovery?: PixRecovery;
  expires_at_unix?: number;
  paid_at?: string;
}

export interface PaymentIntent {
  pix_recovery?: PixRecovery;
  verification?: "unavailable" | "paused";
  experience?: Experience;
  intent_id: string;
  method: string;
  status: string;
  pix_code?: string;
  pix_qr_url?: string;
  stripe_client_secret?: string;
  stripe_publishable_key?: string;
  stripe_account_id?: string;
  invoice_url?: string;
  crypto_chain?: string;
  crypto_chain_label?: string;
  crypto_network?: string;
  crypto_token_symbol?: string;
  crypto_amount_display?: string;
  crypto_amount_atomic?: string;
  crypto_destination_address?: string;
  crypto_token_address?: string;
  crypto_chain_id?: number;
  crypto_rpc_url?: string;
  crypto_block_explorer_url?: string;
  crypto_native_currency?: { name: string; symbol: string; decimals: number };
  crypto_transfers?: Array<{
    kind?: "merchant" | "platform_fee";
    destination_address: string;
    amount_atomic: string;
    amount_display: string;
  }>;
  expires_at_unix?: number;
  amount_cents?: number;
}

export type CheckoutPaymentMethod = "pix" | "boleto" | "credito" | "debito" | "crypto";

export class CheckoutSession {
  private paymentRecoveryPending = false;
  private crossSellRecoveryPending = false;
  get requiresCrossSellReconciliation(): boolean { return this.crossSellRecoveryPending; }
  private token: string;
  private merchantId: string;
  private baseUrl: string;
  private embedBaseUrl: string;
  private globalUserId: string | undefined;
  private buyerAccessToken: string | undefined;
  private readonly onRefreshEmbedToken: ((previousEmbedToken: string) => Promise<string | null>) | undefined;
  private tokenRefresh: Promise<boolean> | null = null;
  private sessionId: string | null = null;
  private experience?: Experience;
  private paymentRevision = 0;
  private conversationId: string | null = null;
  private protectedChat = false;
  private pendingMessageId?: string;
  private chatInFlight = false;
  private pendingReference?: PendingChatReference;
  chatState?: ChatState;
  private readonly displayedTurns = new Set<string>();
  private readonly displayInFlight = new Map<string, Promise<void>>();

  get requiresChatRecovery(): boolean { return !!this.pendingMessageId || this.paymentRecoveryPending; }
  get usesDurableChat(): boolean { return this.protectedChat; }

  constructor(config: CheckoutSessionConfig) {
    this.token = config.embedToken;
    this.merchantId = config.merchantId;
    this.baseUrl = config.apiBaseUrl.replace(/\/$/, "");
    this.embedBaseUrl = (config.embedApiBaseUrl ?? config.apiBaseUrl).replace(/\/$/, "");
    this.globalUserId = config.globalUserId;
    this.buyerAccessToken = config.buyerAccessToken;
    this.onRefreshEmbedToken = config.onRefreshEmbedToken;
    if (Number.isSafeInteger(config.paymentRevision) && config.paymentRevision! >= 0) this.paymentRevision = config.paymentRevision!;
  }

  get currentSessionId(): string | null {
    return this.sessionId;
  }

  /** Availability uses the existing scoped embed proof without buyer credentials. */
  get serviceBookingReadAccess(): ServiceBookingReadAccess | null {
    return this.token && this.merchantId ? { merchantId: this.merchantId, embedToken: this.token,
      apiBaseUrl: this.baseUrl, embedApiBaseUrl: this.embedBaseUrl } : null;
  }

  /** Private UI transport data; never included in model blocks or request JSON. */
  get serviceBookingAccess(): ServiceBookingAccess | null {
    return this.buyerAccessToken && this.globalUserId ? { merchantId: this.merchantId, embedToken: this.token,
      buyerAccessToken: this.buyerAccessToken, globalUserId: this.globalUserId,
      apiBaseUrl: this.baseUrl, embedApiBaseUrl: this.embedBaseUrl } : null;
  }

  get apiBaseUrl(): string {
    return this.baseUrl;
  }

  get embedApiBaseUrl(): string {
    return this.embedBaseUrl;
  }

  get authToken(): string {
    return this.token;
  }

  get currentMerchantId(): string {
    return this.merchantId;
  }

  private headers(): Record<string, string> {
    return {
      "Content-Type": "application/json",
      Authorization: `Bearer ${this.token}`,
    };
  }

  /** A 401 from an expired token has not reached a payment provider. Renew the
   * signed capability once, retain the bound checkout session and retry the
   * original idempotent request. */
  private async refreshExpiredEmbedToken(error: CheckoutApiError): Promise<boolean> {
    if (error.code !== "embed_session_token_expired" || !this.onRefreshEmbedToken) return false;
    if (!this.tokenRefresh) {
      this.tokenRefresh = this.onRefreshEmbedToken(this.token)
        .then((token) => {
          if (!token) return false;
          this.token = token;
          return true;
        })
        .catch(() => false)
        .finally(() => { this.tokenRefresh = null; });
    }
    return this.tokenRefresh;
  }

  async start(): Promise<StartResponse> {
    const res = await fetch(`${this.embedBaseUrl}/embed/start`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({
        merchant_id: this.merchantId,
        cart: { items: [] },
        customer_hints: this.globalUserId ? { externalCustomerId: this.globalUserId } : {},
        global_user_id: this.globalUserId || undefined,
        buyer_access_token: this.buyerAccessToken || undefined,
      }),
    });
    if (!res.ok) throw await CheckoutApiError.fromResponse("embed_start", res);
    const data = (await res.json()) as StartResponse;
    this.sessionId = data.session_id;
    this.conversationId = data.conversation_id ?? data.session_id;
    this.protectedChat = data.chat_protocol === "durable_v2";
    this.pendingReference = new PendingChatReference(`zyon:chat:v2:${JSON.stringify([this.embedBaseUrl, this.merchantId, this.sessionId, this.conversationId])}`);
    this.pendingMessageId = this.pendingReference.read();
    this.experience = data.experience;
    if (this.protectedChat || this.pendingMessageId) {
      this.protectedChat = true;
      await this.refreshChatState();
    }
    return data;
  }

  async fetchCart(): Promise<{ items: CartItem[]; total: number; discount: number; cashbackCents?: number; commercialBenefitsVersion?: number; serviceFee: number; totalToPay?: number }> {
    return cartFromExperience(this.experience);
  }

  async chat(message: string, voiceTurnToken?: string): Promise<ChatResponse> {
    this.assertSession();
    this.assertCommercialReconciled();
    if (this.requiresChatRecovery || this.chatInFlight) throw new ChatRecoveryRequired();
    const messageId = crypto.randomUUID();
    this.chatInFlight = true;
    if (this.protectedChat) this.setPending(messageId);
    try {
      const res = await fetch(`${this.embedBaseUrl}/embed/chat`, {
        method: "POST",
        headers: this.headers(),
        body: JSON.stringify({
          session_id: this.sessionId,
          user_message: message,
          voice_turn_token: voiceTurnToken,
          conversation_id: this.conversationId,
          message_id: messageId,
        }),
      });
      if (!res.ok) {
        const error = await CheckoutApiError.fromResponse("embed_chat", res);
        if (error.chatRequest) {
          this.protectedChat = true;
          this.setPending(error.chatRequest.message_id);
        }
        // A quota/rate rejection is reported without a receipt on its first
        // response. Query the durable state instead of assuming no work ran.
        if (this.protectedChat) throw new ChatRecoveryRequired();
        throw error;
      }
      const response = await res.json() as ChatResponse;
      const receipt = chatReceipt(response.chat_request);
      if (this.protectedChat || receipt) {
        this.protectedChat = true;
        if (receipt?.message_id !== messageId || receipt.status !== "completed") throw new ChatRecoveryRequired();
        this.setPending(undefined);
      }
      if (response.experience) this.experience = { ...this.experience, ...response.experience };
      if (this.protectedChat && response.stage === "payment_pending") {
        const state = await this.refreshChatState();
        if (state.payment_intent_id) throw new ChatRecoveryRequired();
      }
      return response;
    } catch (error) {
      if (this.protectedChat) { if (!this.pendingMessageId) this.setPending(messageId); throw new ChatRecoveryRequired(); }
      throw error;
    } finally { this.chatInFlight = false; }
  }

  async reopenCheckout(section: CheckoutEditSection, retryIntentId?: string): Promise<Experience> {
    this.assertSession();
    if (this.pendingMessageId || this.chatInFlight) throw new ChatRecoveryRequired();
    const body = JSON.stringify({ session_id: this.sessionId, section, ...(retryIntentId ? { retry_intent_id: retryIntentId } : {}), buyer_access_token: this.buyerAccessToken || undefined });
    let response = await fetch(`${this.embedBaseUrl}/embed/checkout/edit`, { method: "POST", headers: this.headers(), body });
    if (!response.ok) {
      const error = await CheckoutApiError.fromResponse("embed_checkout_edit", response);
      if (!await this.refreshExpiredEmbedToken(error)) throw error;
      response = await fetch(`${this.embedBaseUrl}/embed/checkout/edit`, { method: "POST", headers: this.headers(), body });
      if (!response.ok) throw await CheckoutApiError.fromResponse("embed_checkout_edit", response);
    }
    const result = await response.json() as { experience: Experience; revision?: number };
    cartFromExperience(result.experience);
    this.experience = result.experience;
    this.paymentRevision = Math.max(this.paymentRevision + 1, result.revision ?? 0);
    this.paymentRecoveryPending = false;
    this.crossSellRecoveryPending = false;
    if (this.chatState) this.chatState = { ...this.chatState, payment_intent_id: undefined };
    return this.experience;
  }

  private setPending(messageId: string | undefined) {
    this.pendingMessageId = messageId;
    this.pendingReference?.write(messageId);
  }

  /** Visibility telemetry only. Never creates a chat/payment or blocks checkout.
   * The component verifies visibility; this verifies the exact rendered text. */
  async reportChatDisplay(reference: ChatDisplayReference, text: string): Promise<void> {
    this.assertSession();
    const ref = chatDisplayReference(reference);
    if (!ref || !text || text.length > 20_000 || !globalThis.crypto?.subtle) return;
    if (this.displayedTurns.has(ref.turn_id)) return;
    const inFlight = this.displayInFlight.get(ref.turn_id);
    if (inFlight) return inFlight;
    const task = (async () => {
      const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
      const hash = Array.from(new Uint8Array(bytes), value => value.toString(16).padStart(2, "0")).join("");
      if (hash !== ref.text_hash) return;
      const res = await fetch(`${this.embedBaseUrl}/embed/chat/display`, { method: "POST", headers: this.headers(),
        signal: AbortSignal.timeout(10_000), body: JSON.stringify({ session_id: this.sessionId,
          conversation_id: this.conversationId, display_ref: ref, definition: "widget-visible-text-v1" }) });
      if (!res.ok) throw await CheckoutApiError.fromResponse("embed_chat_display", res);
      const receipt = await res.json() as { status?: string };
      if (receipt.status !== "recorded") throw new Error("checkout_chat_display_invalid_receipt");
      this.displayedTurns.add(ref.turn_id);
    })();
    this.displayInFlight.set(ref.turn_id, task);
    try { await task; } finally { this.displayInFlight.delete(ref.turn_id); }
  }

  async refreshChatState(): Promise<ChatState> {
    this.assertSession();
    const query = new URLSearchParams({ session_id: this.sessionId! });
    if (this.pendingMessageId) query.set("message_id", this.pendingMessageId);
    const res = await fetch(`${this.embedBaseUrl}/embed/chat/state?${query}`, { headers: this.headers(), cache: "no-store", signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw await CheckoutApiError.fromResponse("embed_chat_state", res);
    const state = parseChatState(await res.json(), this.sessionId!, this.conversationId!);
    if (this.protectedChat && state.protocol !== "durable_v2") throw new ChatRecoveryRequired();
    this.protectedChat = state.protocol === "durable_v2";
    if (state.active_request) this.setPending(state.active_request.message_id);
    else if (this.pendingMessageId && state.request?.message_id === this.pendingMessageId
      && ["completed", "reconciled", "rejected"].includes(state.request.status)) this.setPending(undefined);
    this.chatState = state;
    this.paymentRecoveryPending = !!state.payment_intent_id;
    return state;
  }

  async recoverChat(): Promise<ChatState> {
    if (this.chatInFlight) throw new ChatRecoveryRequired();
    this.chatInFlight = true;
    try {
      await this.refreshChatState();
      if (this.pendingMessageId) {
        const res = await fetch(`${this.embedBaseUrl}/embed/chat/reconcile`, { method: "POST", headers: this.headers(), signal: AbortSignal.timeout(10_000),
          body: JSON.stringify({ session_id: this.sessionId, conversation_id: this.conversationId, message_id: this.pendingMessageId }) });
        if (!res.ok) throw await CheckoutApiError.fromResponse("embed_chat_reconcile", res);
        const receipt = chatReceipt((await res.json() as { chat_request?: unknown }).chat_request);
        if (receipt?.message_id !== this.pendingMessageId || !["completed", "reconciled", "rejected"].includes(receipt.status)) throw new ChatRecoveryRequired();
        // A receipt never substitutes for refreshing the server conversation.
        await this.refreshChatState();
      }
      if (this.pendingMessageId) throw new ChatRecoveryRequired();
      return this.chatState!;
    } finally { this.chatInFlight = false; }
  }

  async createRealtimeVoiceSession(sdp: string): Promise<RealtimeVoiceCall> {
    this.assertSession();
    this.assertCommercialReconciled();
    if (this.requiresChatRecovery) throw new ChatRecoveryRequired();
    const res = await fetch(`${this.embedBaseUrl}/embed/realtime/session`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({ session_id: this.sessionId, sdp: normalizeRealtimeSdp(sdp) }),
    });
    return readRealtimeVoiceCall(res);
  }

  async realtimeVoiceContext(): Promise<{ instructions: string }> {
    this.assertSession();
    this.assertCommercialReconciled();
    if (this.requiresChatRecovery) throw new ChatRecoveryRequired();
    const res = await fetch(`${this.embedBaseUrl}/embed/realtime/context`, {
      method: "POST", headers: this.headers(), body: JSON.stringify({ session_id: this.sessionId }),
    });
    if (!res.ok) throw await CheckoutApiError.fromResponse("embed_realtime_context", res);
    const data = await res.json() as { instructions?: unknown };
    if (typeof data.instructions !== "string" || !data.instructions.trim()) throw new Error("invalid_realtime_context");
    return { instructions: data.instructions };
  }

  async updateCartItemQty(sku: string, quantity: number, variant?: string): Promise<StartResponse> {
    return this.updateCart([{ sku, quantity, variant }]);
  }

  async updateCart(items: Array<{ sku: string; quantity: number; variant?: string }>): Promise<StartResponse> {
    this.assertSession();
    this.assertCommercialReconciled();
    const res = await fetch(`${this.embedBaseUrl}/embed/cart`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({ session_id: this.sessionId, items }),
    });
    if (!res.ok) throw new Error(`embed_cart_failed: ${res.status}`);
    const response = await res.json() as StartResponse;
    cartFromExperience(response.experience);
    this.experience = response.experience;
    this.paymentRevision += 1;
    return response;
  }

  async readConversion(signal: AbortSignal, method?: CheckoutPaymentMethod | null): Promise<ConversionView | undefined> {
    this.assertSession();
    const params = new URLSearchParams({ session_id: this.sessionId! });
    if (method) {
      const selection = method === "credito" ? "credit_card" : method === "debito" ? "debit_card" : method;
      params.set("payment_selection", selection);
    }
    const url = this.embedBaseUrl + "/embed/checkout/conversion?" + params;
    const res = await fetch(url, { signal, headers: this.headers(), cache: "no-store" });
    if (!res.ok) return;
    return (await res.json()).conversion;
  }

  async exposeConversion({ offerId, revision }: ConversionAction) {
    this.assertSession();
    await fetch(this.embedBaseUrl + "/embed/checkout/conversion/exposure", {
      method: "POST", headers: this.headers(),
      body: JSON.stringify({ session_id: this.sessionId, offerId, revision }),
      signal: AbortSignal.timeout(5000),
    });
  }

  async answerConversion({ kind, offerId, revision }: ConversionAction, decision: "accept" | "decline") {
    this.assertSession();
    const session_id = this.sessionId;
    const res = await fetch(this.embedBaseUrl + "/embed/checkout/conversion", {
      method: "POST", headers: this.headers(),
      body: JSON.stringify({ session_id, offerId, revision, kind, decision }),
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) throw new Error("conversion_unavailable");
    if (decision === "decline") return;
    const result = await res.json() as { experience: Experience; persistenceVersion: number };
    if (this.sessionId !== session_id || !(result.persistenceVersion > Number(revision))) {
      throw new Error("conversion_stale");
    }
    cartFromExperience(result.experience);
    this.experience = result.experience;
    this.paymentRevision = Math.max(this.paymentRevision + 1, result.persistenceVersion);
    return this.experience;
  }

  async quoteCrossSell(suggestionId: string, targets: NormalCheckoutCrossSellTargetSelection[]): Promise<NormalCheckoutCrossSellQuote> {
    this.assertSession();
    if (this.crossSellRecoveryPending) throw new Error("cross_sell_reconciliation_required");
    const sessionId = this.sessionId, merchantId = this.merchantId;
    const request = normalCheckoutCrossSellHttpQuoteSchema.parse({ session_id: sessionId, suggestion_id: suggestionId, targets });
    const res = await fetch(`${this.embedBaseUrl}/embed/cross-sell/quote`, {
      method: "POST", headers: this.headers(), body: JSON.stringify(request),
    });
    if (!res.ok) throw await CheckoutApiError.fromResponse("cross_sell_quote", res);
    const parsed = normalCheckoutCrossSellQuoteSchema.safeParse(await res.json());
    const key = (sku: string, variantId: string, quantity: number, optionIds: readonly string[] = []) =>
      JSON.stringify([sku, variantId, quantity, [...optionIds].sort()]);
    if (!parsed.success || this.sessionId !== sessionId || this.merchantId !== merchantId
      || parsed.data.merchantId !== merchantId || parsed.data.sessionId !== sessionId || parsed.data.suggestionId !== suggestionId
      || JSON.stringify(parsed.data.pricing.targets.map(target => key(target.sku, target.variantId, target.acceptedQuantity, target.selectedOptionItemIds)).sort())
        !== JSON.stringify(request.targets.map(target => key(target.sku, target.variant_id, target.quantity, target.selected_option_item_ids)).sort()))
      throw new Error("cross_sell_quote_invalid");
    return parsed.data;
  }

  async acceptCrossSell(suggestionId: string, sku: string, expectedQuote?: unknown, isCurrent: () => boolean = () => true): Promise<CrossSellAcceptResponse> {
    this.assertSession();
    if (this.crossSellRecoveryPending) throw new Error("cross_sell_reconciliation_required");
    const merchantId = this.merchantId, sessionId = this.sessionId;
    const request = normalCheckoutCrossSellHttpAcceptanceSchema.parse({ session_id: sessionId, suggestion_id: suggestionId,
      accepted_skus: [sku], expected_quote: expectedQuote });
    if (request.expected_quote.merchantId !== merchantId) throw new Error("cross_sell_quote_invalid");
    const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(request.expected_quote)));
    const quoteHash = Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
    if (this.merchantId !== merchantId || this.sessionId !== sessionId || !isCurrent()) throw new Error("cross_sell_quote_invalid");
    this.crossSellRecoveryPending = true;
    const res = await fetch(`${this.embedBaseUrl}/embed/cross-sell/accept`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify(request),
    });
    if (!res.ok) {
      const error = await CheckoutApiError.fromResponse("cross_sell_accept", res);
      if (error.status === 422 && error.code === "cross_sell_quote_review_required") this.crossSellRecoveryPending = false;
      throw error;
    }
    const response = normalCheckoutCrossSellHttpAcceptanceResponseSchema.parse(await res.json()), ack = response.acknowledgement;
    if (this.merchantId !== merchantId || this.sessionId !== sessionId || ack.merchantId !== merchantId || ack.sessionId !== sessionId
      || ack.suggestionId !== suggestionId || ack.persistenceVersion !== request.expected_quote.sessionVersion + 1 || ack.quoteHash !== quoteHash)
      throw new Error("cross_sell_acknowledgement_invalid");
    if (response.projection_status === "available") {
      const q = request.expected_quote.pricing, cents = (value: number) => Math.round(value * 100);
      const lineKey = (variantId: string, productId: string, sku: string, quantity: number, price: number, options: string[]) => JSON.stringify([variantId, productId, sku, quantity, price, [...options].sort()]);
      const actual = response.cart.items.map(item => {
        const selection: unknown = item.variant === undefined ? [item.variantId, []] : JSON.parse(item.variant);
        if (!Array.isArray(selection) || selection.length !== 2 || selection[0] !== item.variantId || !Array.isArray(selection[1])
          || selection[1].some(value => typeof value !== "string")) throw new Error("cross_sell_projection_invalid");
        return lineKey(item.variantId, item.product_id, item.sku, item.quantity, cents(item.price), selection[1]);
      }).sort();
      const expected = q.items.map(item => lineKey(item.variantId, item.productId, item.sku, item.quantity, item.unitPriceCents, (item.selectedOptions ?? []).map(option => option.itemId))).sort();
      if (cents(response.cart.total) !== q.merchandiseSubtotalCents || cents(response.cart.currentDiscount ?? 0) !== q.cartDiscountCents
        || JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error("cross_sell_projection_invalid");
      // The legacy experience omits catalog fulfillment metadata. Copy only
      // the typed pair from this SAME confirmed public cart, after exact
      // canonical identities/options/quantities/cents matched the shown quote.
      const displayKey=(sku:string,quantity:number,price:number,variant?:string)=>JSON.stringify([sku,quantity,cents(price),variant??null]);
      response.experience={...response.experience,items:response.experience.items.map(item=>{
        const matches=response.cart.items.filter(line=>displayKey(line.sku,line.quantity,line.price,line.variant)===displayKey(item.sku,item.quantity,item.unit_price,item.variant));
        if(matches.length!==1)throw new Error("cross_sell_projection_invalid");
        const line=matches[0]!;
        if(item.productType!==undefined&&item.productType!==line.productType
          ||item.fulfillmentStrategy!==undefined&&item.fulfillmentStrategy!==line.fulfillmentStrategy)throw new Error("cross_sell_projection_invalid");
        return {...item,...(line.productType===undefined?{}:{productType:line.productType}),
          ...(line.fulfillmentStrategy===undefined?{}:{fulfillmentStrategy:line.fulfillmentStrategy})};
      })};
      cartFromExperience(response.experience);
      this.experience = response.experience;
      this.paymentRevision += 1;
      this.crossSellRecoveryPending = false;
    }
    return response;
  }

  private shippingQuoteId?: string;

  async fetchShippingQuote(destinationZip?: string): Promise<Array<{ key: string; label: string; tag: string; sub: string; cost: number }>> {
    this.assertSession();
    this.assertCommercialReconciled();
    this.shippingQuoteId = undefined;
    const body: Record<string, unknown> = { session_id: this.sessionId };
    if (destinationZip) body.destination_zip = destinationZip;
    const res = await fetch(`${this.embedBaseUrl}/embed/shipping/quote`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify(body),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      options?: Array<{ carrier: string; method: string; deliveryDays?: number; customerPrice: number; carrierKey: string }>;
      id?: string;
      results?: Array<{ carrier_key: string; label: string; price: number; eta_days: number; is_free?: boolean; estimated_value?: number; estimated_unit?: "minutes" | "days" }>;
    };
    const rawOptions = data.options ?? [];
    const rawResults = data.results ?? [];
    this.shippingQuoteId = data.id;
    if (rawOptions.length > 0) {
      return rawOptions.map((o) => ({
        key: o.carrierKey,
        label: `${o.carrier} ${o.method}`.trim(),
        tag: o.deliveryDays ? `${o.deliveryDays} dias` : "A confirmar",
        sub: o.carrier,
        cost: Math.round(o.customerPrice * 100),
      }));
    }
    return rawResults.map((r) => ({
      key: r.carrier_key,
      label: r.label,
      tag: r.estimated_unit === "minutes" ? `${r.estimated_value} minutos` : r.eta_days ? `${r.eta_days} dia${r.eta_days > 1 ? "s" : ""}` : "A confirmar",
      sub: r.is_free ? "Grátis" : `R$ ${(r.price / 100).toFixed(2)}`,
      cost: r.price,
    }));
  }

  async selectShipping(key: string): Promise<{ ok: boolean; shipping: { carrier: string; method: string; carrierKey: string; customerPrice: number } }> {
    this.assertSession();
    this.assertCommercialReconciled();
    console.log('[WIDGET-DBG] API selectShipping', { key, sessionId: this.sessionId });
    const res = await fetch(`${this.embedBaseUrl}/embed/shipping/select`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({ session_id: this.sessionId, carrier_key: key, quote_id: this.shippingQuoteId }),
    });
    if (!res.ok) {
      const errorBody = await res.text().catch(() => "");
      console.error('[WIDGET-DBG] API selectShipping failed', { status: res.status, body: errorBody });
      throw new Error(`embed_shipping_failed: ${res.status} ${errorBody}`);
    }
    const result = await res.json();
    console.log('[WIDGET-DBG] API selectShipping response', result);
    return result;
  }

  async readChatPayment(state: ChatState): Promise<PaymentIntent | undefined> {
    this.assertSession();
    if (state.session_id !== this.sessionId || state.conversation_id !== this.conversationId || state.active_request) {
      throw new ChatRecoveryRequired();
    }
    if (!state.payment_intent_id) return undefined;
    const query = new URLSearchParams({ session_id: this.sessionId!, intent_id: state.payment_intent_id });
    const res = await fetch(`${this.embedBaseUrl}/embed/chat/payment?${query}`, {
      headers: this.headers(), cache: "no-store", signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw await CheckoutApiError.fromResponse("embed_chat_payment", res);
    const intent = await this.mapPaymentResponse(res);
    if (intent.intent_id !== state.payment_intent_id || intent.status === "pending") throw new ChatRecoveryRequired();
    if (intent.status === "requires_action" && (
      (intent.method === "pix" && !intent.pix_code) || (intent.method === "boleto" && !intent.invoice_url)
      || (intent.method === "credito" && !intent.invoice_url && (!intent.stripe_client_secret || !intent.stripe_publishable_key))
    )) throw new ChatRecoveryRequired();
    this.paymentRecoveryPending = false;
    return intent;
  }

  async createPaymentIntent(
    method: "pix" | "boleto" | "credito" | "debito" | "crypto",
    installments?: number,
    options?: { chain?: "polygon" | "base"; confirmedCartFingerprint?: string }
  ): Promise<PaymentIntent> {
    this.assertSession();
    if (this.crossSellRecoveryPending) throw new Error("cross_sell_reconciliation_required");
    if (this.pendingMessageId || this.chatInFlight || this.chatState?.payment_intent_id) throw new ChatRecoveryRequired();
    const apiMethod = method === "credito" || method === "debito" ? "card" : method;
    const idempotencyKey = `pay_${this.sessionId}_${apiMethod}_${this.paymentRevision}`;
    console.log('[WIDGET-DBG] API createPaymentIntent', { method: apiMethod, sessionId: this.sessionId });
    const body = JSON.stringify({
      session_id: this.sessionId,
      idempotency_key: idempotencyKey,
      method: apiMethod,
      installments,
      ...(options?.chain ? { preferred_chain: options.chain } : {}),
      ...(options?.confirmedCartFingerprint ? { confirmed_cart_fingerprint: options.confirmedCartFingerprint } : {}),
    });
    let res = await fetch(`${this.embedBaseUrl}/embed/payment/intents`, {
      method: "POST",
      headers: this.headers(),
      body,
    });
    if (!res.ok) {
      let error = await CheckoutApiError.fromResponse("embed_payment", res);
      if (await this.refreshExpiredEmbedToken(error)) {
        res = await fetch(`${this.embedBaseUrl}/embed/payment/intents`, { method: "POST", headers: this.headers(), body });
        if (res.ok) return this.mapPaymentResponse(res, method);
        error = await CheckoutApiError.fromResponse("embed_payment", res);
      }
      if (error.checkoutReview) {
        const review = error.checkoutReview;
        this.experience = { ...this.experience, commercial_nudge: undefined,
          items: review.cart.items.map(item => ({ sku: item.sku, name: item.name, quantity: item.quantity, unit_price: item.price, variant: item.variant })),
          shipping: review.shipping, totals: { subtotal: review.cart.total, discount: review.cart.currentDiscount ?? 0,
            shipping: review.shipping?.customerPrice ?? 0, service_fee: review.service_fee_cents / 100,
            total: review.order_total_cents / 100, total_to_pay: review.total_to_pay_cents / 100 } };
      }
      throw error;
    }
    return this.mapPaymentResponse(res, method);
  }

  private async mapPaymentResponse(res: Response, method?: PaymentIntent["method"]): Promise<PaymentIntent> {
    const raw = (await res.json()) as {
      id: string;
      status: string;
      method: string;
      amountCents: number;
      experience?: Experience;
      buyerFacing?: {
        qrCodeCopyPaste?: string;
        encodedQrImage?: string;
        invoiceUrl?: string;
        clientSecret?: string;
        stripePublishableKey?: string;
        stripeAccountId?: string;
        quoteExpiresAt?: string;
        chain?: "polygon" | "base";
        chainLabel?: string;
        evmNetwork?: "mainnet" | "testnet";
        tokenSymbol?: "USDC";
        amountDisplay?: string;
        amountAtomic?: string;
        destinationAddress?: string;
        tokenAddress?: string;
        transfers?: Array<{
          kind?: "merchant" | "platform_fee";
          destinationAddress?: string;
          amountAtomic?: string;
          amountDisplay?: string;
        }>;
        chainId?: number;
        rpcUrl?: string;
        blockExplorerUrl?: string;
        nativeCurrency?: { name: string; symbol: string; decimals: number };
      };
    };
    if (!raw || typeof raw.id !== "string" || !/^[a-zA-Z0-9_-]{1,200}$/.test(raw.id)
      || !["pix", "card", "boleto", "crypto"].includes(raw.method)
      || !Number.isSafeInteger(raw.amountCents) || raw.amountCents <= 0
      || !["pending", "requires_action", "approved", "failed", "cancelled", "refunded", "chargeback_pending",
        "chargeback_disputed", "chargeback_lost", "chargeback_won"].includes(raw.status)) throw new Error("payment_response_invalid");
    if (method === "pix" && !raw.buyerFacing?.qrCodeCopyPaste?.trim()) {
      throw new Error("pix_payload_unavailable");
    }
    const expiresAtUnix = raw.buyerFacing?.quoteExpiresAt
      ? Math.floor(Date.parse(raw.buyerFacing.quoteExpiresAt) / 1000)
      : undefined;
    const pixQrUrl = raw.buyerFacing?.encodedQrImage
      ? `data:image/png;base64,${raw.buyerFacing.encodedQrImage}`
      : undefined;
    if (raw.experience) {
      cartFromExperience(raw.experience);
      this.experience = { ...this.experience, ...raw.experience };
    }
    return {
      experience: raw.experience,
      intent_id: raw.id,
      method: method ?? (raw.method === "card" ? "credito" : raw.method as PaymentIntent["method"]),
      status: raw.status,
      pix_code: raw.buyerFacing?.qrCodeCopyPaste,
      pix_qr_url: pixQrUrl,
      stripe_client_secret: raw.buyerFacing?.clientSecret,
      stripe_publishable_key: raw.buyerFacing?.stripePublishableKey,
      stripe_account_id: raw.buyerFacing?.stripeAccountId,
      invoice_url: raw.buyerFacing?.invoiceUrl,
      crypto_chain: raw.buyerFacing?.chain,
      crypto_chain_label: raw.buyerFacing?.chainLabel,
      crypto_network: raw.buyerFacing?.evmNetwork,
      crypto_token_symbol: raw.buyerFacing?.tokenSymbol,
      crypto_amount_display: raw.buyerFacing?.amountDisplay,
      crypto_amount_atomic: raw.buyerFacing?.amountAtomic,
      crypto_destination_address: raw.buyerFacing?.destinationAddress,
      crypto_token_address: raw.buyerFacing?.tokenAddress,
      crypto_chain_id: raw.buyerFacing?.chainId,
      crypto_rpc_url: raw.buyerFacing?.rpcUrl,
      crypto_block_explorer_url: raw.buyerFacing?.blockExplorerUrl,
      crypto_native_currency: raw.buyerFacing?.nativeCurrency,
      // Keep every quote entry, including malformed ones, so the payment UI
      // can block before a partial transfer is sent instead of dropping it.
      crypto_transfers: raw.buyerFacing?.transfers?.map((transfer) => ({
        kind: transfer.kind === "merchant" || transfer.kind === "platform_fee" ? transfer.kind : undefined,
        destination_address: typeof transfer.destinationAddress === "string" ? transfer.destinationAddress : "",
        amount_atomic: typeof transfer.amountAtomic === "string" ? transfer.amountAtomic : "",
        amount_display: typeof transfer.amountDisplay === "string" ? transfer.amountDisplay : "",
      })),
      expires_at_unix: Number.isSafeInteger(expiresAtUnix) ? expiresAtUnix : undefined,
      amount_cents: raw.amountCents,
    };
  }

  async getDigitalAccess(intentId: string, signal?: AbortSignal): Promise<{ products: Array<{ id: string; name: string; status: string; expiresAt: string; url?: string }> }> {
    this.assertSession();
    const response = await fetch(`${this.embedBaseUrl}/embed/payment/intents/${encodeURIComponent(intentId)}/digital-access?session_id=${encodeURIComponent(this.sessionId!)}`, {
      headers: this.headers(), cache: "no-store", signal,
    });
    if (!response.ok) throw new Error("digital_access_failed");
    const body = await response.json();
    if (!Array.isArray(body.products)) throw new Error("digital_access_invalid");
    return body;
  }

  async getPaymentStatus(intentId: string): Promise<PaymentStatus> {
    this.assertSession();
    const res = await fetch(
      `${this.embedBaseUrl}/embed/payment/intents/${encodeURIComponent(intentId)}/status?session_id=${encodeURIComponent(this.sessionId!)}`,
      {
        method: "GET", cache: "no-store", signal: AbortSignal.timeout(10_000),
        headers: this.headers(),
      }
    );
    if (!res.ok) throw new Error(`embed_payment_status_failed: ${res.status}`);
    const status = await res.json() as PaymentStatus;
    if (status.intent_id !== intentId) throw new Error("payment_status_identity_mismatch");
    return status;
  }

  async confirmStripePayment(intentId: string): Promise<{ status: string; intent_id: string }> {
    this.assertSession();
    const res = await fetch(`${this.embedBaseUrl}/embed/payment/intents/${encodeURIComponent(intentId)}/stripe/confirm`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({
        session_id: this.sessionId,
      }),
    });
    if (!res.ok) throw new Error(`stripe_confirm_failed: ${res.status}`);
    return res.json() as Promise<{ status: string; intent_id: string }>;
  }

  async applyOffer(offerId: string): Promise<unknown> {
    this.assertSession();
    this.assertCommercialReconciled();
    const res = await fetch(`${this.embedBaseUrl}/embed/offers/apply`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({ session_id: this.sessionId, offer_id: offerId }),
    });
    if (!res.ok) throw new Error(`embed_offer_failed: ${res.status}`);
    return res.json();
  }

  async applyCoupon(code: string, cart: { items: Array<{ sku: string; name: string; price: number; quantity: number }>; total: number }): Promise<{
    discount_applied: number;
    shipping_discount_applied?: number;
    coupon: Record<string, unknown>;
    experience?: Experience;
  }> {
    this.assertSession();
    this.assertCommercialReconciled();
    const res = await fetch(`${this.embedBaseUrl}/embed/coupons/apply`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({ session_id: this.sessionId, merchant_id: this.merchantId, code, cart }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error((err as { detail?: string }).detail || `coupon_apply_failed: ${res.status}`);
    }
    const response = await res.json() as {
      discount_applied: number;
      shipping_discount_applied?: number;
      coupon: Record<string, unknown>;
      experience?: Experience;
    };
    if (response.experience) {
      cartFromExperience(response.experience);
      this.experience = response.experience;
      this.paymentRevision += 1;
    }
    return response;
  }

  async updateCustomer(data: Record<string, unknown>): Promise<unknown> {
    this.assertSession();
    this.assertCommercialReconciled();
    const res = await fetch(`${this.embedBaseUrl}/embed/customer/update`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({ session_id: this.sessionId, ...data }),
    });
    if (!res.ok) throw new Error(`embed_customer_failed: ${res.status}`);
    return res.json();
  }

  async updateFiscalRecipient(recipient: Record<string, unknown>): Promise<{ recipient: Record<string, unknown>; personal?: { cpf?: string; fullName?: string } }> {
    this.assertSession();
    this.assertCommercialReconciled();
    const sessionId = this.sessionId;
    const response = await fetch(`${this.embedBaseUrl}/embed/customer/fiscal`, { method: "POST", headers: this.headers(),
      body: JSON.stringify({ session_id: sessionId, recipient }), signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw await CheckoutApiError.fromResponse("fiscal_recipient", response);
    const result = await response.json();
    if (this.sessionId !== sessionId || result?.ok !== true || !result.recipient || typeof result.recipient !== "object") throw new Error("fiscal_recipient_response_invalid");
    return { recipient: result.recipient, ...(result.personal ? { personal: result.personal } : {}) };
  }

  async prepareFiscalRecipient(mode?: "buyer" | "other"): Promise<FiscalRecipientPreparation> {
    this.assertSession(); const sessionId = this.sessionId;
    this.assertCommercialReconciled();
    const response = await fetch(`${this.embedBaseUrl}/embed/customer/fiscal/prepare`, { method: "POST", headers: this.headers(),
      body: JSON.stringify({ session_id: sessionId, ...(mode ? { mode } : {}) }), signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw await CheckoutApiError.fromResponse("fiscal_recipient", response);
    const result = await response.json();
    if (this.sessionId !== sessionId || typeof result.active !== "boolean" || !["buyer", "other"].includes(result.mode)
      || !Array.isArray(result.fields) || !result.recipient || typeof result.recipient !== "object") throw new Error("fiscal_recipient_response_invalid");
    return result;
  }

  async lookupFiscalAddress(postalCode: string): Promise<Record<string, string>> {
    this.assertSession(); const sessionId = this.sessionId;
    const response = await fetch(`${this.embedBaseUrl}/embed/customer/fiscal/address`, { method: "POST", headers: this.headers(),
      body: JSON.stringify({ session_id: sessionId, postal_code: postalCode }), signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw await CheckoutApiError.fromResponse("fiscal_address", response);
    const result = await response.json();
    if (this.sessionId !== sessionId || !/^\d{7}$/.test(result?.address?.cityCode ?? "")) throw new Error("fiscal_address_response_invalid");
    return result.address;
  }

  private assertSession(): void {
    if (!this.sessionId) throw new Error("session_not_started");
  }
  private assertCommercialReconciled(): void {
    if (this.crossSellRecoveryPending) throw new Error("cross_sell_reconciliation_required");
  }
}

/**
 * Convert API cross-sell suggestions (experience.suggestedProducts) into a
 * `cross_sell` ChatBlock the widget's block renderer already understands.
 * Returns null when there is nothing to show.
 */
export function crossSellBlockFromSuggestions(
  suggestions: SuggestedProduct[] | undefined
): ChatBlock | null {
  if (!suggestions?.length) return null;
  const displayMode = suggestions[0]?.display_mode ?? "inline";
  return {
    type: "cross_sell",
    data: {
      displayMode,
      products: suggestions.map((p) => ({
        id: p.sku,
        suggestionId: p.suggestion_id,
        sku: p.sku,
        variantId: p.variant_id,
        productId: p.product_id,
        name: p.name,
        price: p.unit_price,
        image: p.image_url,
        inStock: p.in_stock !== false,
        optionGroups: p.option_groups?.map(group => ({ required: group.required })),
      })),
    },
  };
}
