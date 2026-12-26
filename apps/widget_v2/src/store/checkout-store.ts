import { create } from "zustand";
import { paymentRequiresCpf } from "@/lib/payment-contact";
import { checkoutEditIntent } from "@zyon/shared-types";
import type { ChatState } from "@/api/chat-protocol";
import {
  CheckoutSession,
  checkoutShippingFromExperience,
  crossSellBlockFromSuggestions,
  cartFromExperience as projectCartFromExperience,
  commercialBenefitsVersionFromExperience,
  type BrandConfig,
  type AgentConfig,
  type CartItem,
  type ChatBlock,
  type PaymentIntent,
  type CheckoutPaymentMethod,
  type CryptoPaymentsConfig,
  type CommercialNudge,
  type Experience,
} from "@/api/checkout-session";
import {
  initTracking,
  trackEvent,
} from "@/lib/tracking";
import type { TriggerConfig, TriggerName } from "@/lib/triggers";
import type { AdvancedRule, RuleAction } from "@/lib/advanced-rules";
import { evaluateRules } from "@/lib/advanced-rules";
import type { DiscountStage } from "@/components/DiscountBanner";
import { connectPaymentWs } from "@/lib/payment-ws";
import { cardLabels } from "@/lib/card-payment";
import { pixLabels, pixNeedsVerification } from "@/lib/pix-recovery";
import { paymentPollingOutcome } from "@/lib/payment-status";
import {
  checkoutChatErrorMessage,
  checkoutPaymentErrorMessage,
  checkoutStartErrorMessage,
  isMerchantSalesSuspendedError,
  MERCHANT_SALES_SUSPENDED_MESSAGE,
} from "@/lib/checkout-error-message";
import { checkoutTotalWithServiceFee } from "@/lib/checkout-totals";
import { CheckoutApiError } from "@/api/checkout-api-error";
import type { CheckoutPriceReview } from "@/api/checkout-price-review";
import type { NormalCheckoutCrossSellQuote, NormalCheckoutCrossSellTargetSelection } from "@zyon/contracts";

// A complete server snapshot also clears fields omitted because their current
// value is zero. Never retain a prior reservation while displaying a new cart.
function cartFromExperience(experience: Experience | undefined) {
  const cart = projectCartFromExperience(experience);
  return { ...cart, cashbackCents: cart.cashbackCents, commercialBenefitsVersion: cart.commercialBenefitsVersion };
}

export type CheckoutStatus = "loading" | "channel_gate" | "active" | "error" | "completed";
export type CartStatus = "awaiting" | "shipping_calculated" | "ready_to_pay" | "paid";
export const CROSS_SELL_REVIEW_REQUIRED_MESSAGE = "Este complemento precisa de uma nova cotação. Aguarde uma nova sugestão para adicioná-lo.";
export const CROSS_SELL_UNCERTAIN_MESSAGE = "Não foi possível confirmar a inclusão deste complemento. Confira o carrinho antes de continuar.";
export const CROSS_SELL_COMMITTED_REVIEW_MESSAGE = "O complemento foi incluído, mas o resumo precisa ser atualizado. Confira o carrinho antes de pagar. Não adicione novamente.";
export function crossSellQuotationKey(merchantId: string, sessionId: string | null, suggestionId: string): string {
  return JSON.stringify([merchantId, sessionId, suggestionId]);
}
export function crossSellSelectionKey(merchantId: string, sessionId: string | null, suggestionId: string,
  targets: readonly NormalCheckoutCrossSellTargetSelection[]): string {
  return JSON.stringify([merchantId, sessionId, suggestionId, targets.map(target =>
    JSON.stringify([target.sku, target.variant_id, target.quantity, [...(target.selected_option_item_ids ?? [])].sort()])).sort()]);
}
export function crossSellPreparedQuoteKey(quote: NormalCheckoutCrossSellQuote): string {
  return JSON.stringify([crossSellSelectionKey(quote.merchantId, quote.sessionId, quote.suggestionId,
    quote.pricing.targets.map(target => ({ sku: target.sku, variant_id: target.variantId, quantity: target.acceptedQuantity,
      selected_option_item_ids: target.selectedOptionItemIds }))), quote.sessionVersion, quote.contextHash, quote.basisHash]);
}

export interface ShippingOption {
  key: string;
  label: string;
  tag: string;
  sub: string;
  cost: number;
}

export function chooseQuickPurchaseShipping(
  options: ShippingOption[],
  preference: "fastest" | "cheapest",
): ShippingOption | undefined {
  const valid = options.filter((option) => option?.key && option?.label && Number.isFinite(option.cost) && option.cost >= 0);
  if (valid.length === 0) return undefined;
  const deliveryDays = (option: ShippingOption) => {
    const match = option.tag.match(/\d+/);
    return match ? Number(match[0]) : Number.POSITIVE_INFINITY;
  };
  return [...valid].sort((left, right) => {
    if (preference === "cheapest") return left.cost - right.cost || deliveryDays(left) - deliveryDays(right);
    return deliveryDays(left) - deliveryDays(right) || left.cost - right.cost;
  })[0];
}

export interface PaymentMethod {
  key: string;
  label: string;
  sub: string;
}

export type { CheckoutPaymentMethod } from "@/api/checkout-session";

export interface LeadRegistrationInput {
  name: string;
  email: string;
  phone: string;
  cpf: string;
}

interface PendingPayment {
  method: CheckoutPaymentMethod;
  installments?: number;
  chain?: "polygon" | "base";
  sessionId?: string;
  context?: string;
  confirmedCartFingerprint?: string;
}
type PendingPriceReview = PendingPayment & { chain?: "polygon" | "base"; review: CheckoutPriceReview };

function activeDiscountFromNudge(nudge: CommercialNudge | undefined | null): CheckoutState["activeDiscount"] {
  if (!nudge) return null;
  return {
    stage: nudge.kind === "progressive_discount" ? "payment_nudge" : "initial_coupon",
    percent: nudge.discountPercent ?? 0,
    couponCode: nudge.couponCode,
    message: nudge.message,
  };
}

export interface MerchantPaymentConfig {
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
}

export function paymentMethodsForConfig(config: MerchantPaymentConfig): PaymentMethod[] {
  const methods: PaymentMethod[] = [];
  const available = config.paymentMethods;
  if (available?.pix) methods.push({ key: "pix", label: "Pix", sub: "Pagamento instantâneo" });
  if (available?.boleto) methods.push({ key: "boleto", label: "Boleto", sub: "Pague pelo link seguro" });
  // Older API responses may have only stripeEnabled; current responses carry
  // paymentMethods and are always preferred over a theme/client fallback.
  if (available?.card ?? config.stripeEnabled) {
    methods.push({ key: "credito", label: "Cartão de crédito", sub: "Pagamento seguro com cartão" });
    methods.push({ key: "debito", label: "Cartão de débito", sub: "Débito à vista" });
  }
  if (config.cryptoPaymentsEnabled) {
    const token = config.cryptoPayments?.token || "USDC";
    const chain = config.cryptoPayments?.chain || "polygon";
    methods.push({ key: "crypto", label: `Crypto · ${token}`, sub: `Liquida na ${chain} + cashback` });
  }
  return methods;
}

/** Buyer choices are distinct from the provider snapshot. An explicit Pix
 * choice is always offered and revalidated by the payment API when selected. */
export function paymentChoicesForConfig(config: MerchantPaymentConfig): PaymentMethod[] {
  const methods = paymentMethodsForConfig(config);
  return methods.some((method) => method.key === "pix")
    ? methods
    : [{ key: "pix", label: "Pix", sub: "Pagamento instantâneo" }, ...methods];
}

/** Turns an explicit payment chip into the UI payment action it represents. */
export function paymentMethodForQuickReply(text: string): CheckoutPaymentMethod | undefined {
  const normalized = text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase()
    .replace(/[.!]+$/, "");
  // Treat an explicit typed payment choice exactly like its quick reply. This
  // keeps a OneBuyClick preference as a starting point, never a lock-in.
  const requested = /^(?:(?:quero|prefiro|vou|pode ser|trocar|mudar|pagar|usar(?: o)?)(?:\s+(?:para|com|no))?\s+)*/;
  const choice = normalized.replace(requested, "");
  if (/^(pix|pagar com pix)$/.test(normalized) || choice === "pix") return "pix";
  if (/^(boleto|pagar com boleto)$/.test(normalized) || choice === "boleto") return "boleto";
  if (/^(cartao de credito|credito|pagar com cartao)$/.test(normalized) || /^(cartao de credito|credito)$/.test(choice)) return "credito";
  if (/^(cartao de debito|debito)$/.test(normalized) || /^(cartao de debito|debito)$/.test(choice)) return "debito";
  if (/^(pagar com )?(crypto|cripto|usdc)$/.test(normalized)) return "crypto";
  return undefined;
}

/** Pix remains selectable even when the initial provider snapshot is false. */
export function isEnabledPaymentQuickReply(text: string, config: MerchantPaymentConfig): boolean {
  const requested = paymentMethodForQuickReply(text);
  return !requested || paymentChoicesForConfig(config).some((method) => method.key === requested);
}

/** Use the signed stage: services/digital goods can pay without a freight quote. */
export function cartStatusFromExperience(experience: Experience): CartStatus {
  if (experience.stage === "payment" || experience.stage === "payment_pending") return "ready_to_pay";
  if (experience.stage === "shipping" || experience.stage === "data_collection") return "awaiting";
  return experience.shipping ? "shipping_calculated" : "awaiting";
}

/** One action per intent, even when the API says PIX and another source says Pix. */
export function checkoutQuickReplies(replies: string[], config: MerchantPaymentConfig, options: {
  paymentControlsVisible?: boolean; editControlsVisible?: boolean;
} = {}): string[] {
  const seen = new Set<string>();
  return replies.filter(reply => {
    const method = paymentMethodForQuickReply(reply);
    if (method && (options.paymentControlsVisible || !isEnabledPaymentQuickReply(reply, config))) return false;
    const edit = checkoutEditIntent(reply);
    if (edit && options.editControlsVisible) return false;
    const key = method ? `payment:${method}` : edit ? `edit:${edit}` : reply.trim().toLocaleLowerCase("pt-BR");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function retireCheckoutControls(messages: Message[]): Message[] {
  return messages.map(message => ({ ...message, quickReplies: undefined, blocks: message.blocks?.filter(block => ![
    "pix_payment", "hosted_card_payment", "boleto_payment", "stripe_card", "crypto_payment", "crypto_chain_select",
    "checkout_price_review", "payment_methods", "shipping_options", "coupon_input", "address_confirmation", "form_field",
  ].includes(block.type)) }));
}

export interface BuyerData {
  name?: string;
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

function buyerFromExperience(experience: Partial<Experience> | undefined): BuyerData {
  const source = experience?.buyer ?? experience?.customer;
  const buyer: BuyerData = {};
  const name = source?.name ?? source?.fullName;
  if (name !== undefined) buyer.name = name;
  if (source?.email !== undefined) buyer.email = source.email;
  if (source?.phone !== undefined) buyer.phone = source.phone;
  if (source?.cpf !== undefined) buyer.cpf = source.cpf;
  if (source?.isReturning !== undefined) buyer.isReturning = source.isReturning;
  if (source?.purchaseCount !== undefined) buyer.purchaseCount = source.purchaseCount;
  if (source?.address !== undefined) buyer.address = source.address;
  return buyer;
}

function mergeBuyer(current: BuyerData, incoming: BuyerData): BuyerData {
  return {
    ...current,
    ...incoming,
    address: current.address || incoming.address
      ? { ...current.address, ...incoming.address }
      : undefined,
  };
}

function hasCompleteLead(buyer: BuyerData): boolean {
  return Boolean(
    buyer.name?.trim() &&
    buyer.email?.trim() &&
    buyer.phone?.replace(/\D/g, "").length,
  );
}

export interface CartState {
  items: CartItem[];
  total: number;
  /** Buyer service fee supplied by the signed checkout experience, in BRL. */
  serviceFee: number;
  /** Authoritative buyer charge from the checkout API before local cart changes. */
  totalToPay?: number;
  /** Projection of a server-confirmed cashback reservation, never charge authority. */
  cashbackCents?: number;
  /** Server revision changes when commercial origins change, even at the same discount amount. */
  commercialBenefitsVersion?: number;
  shipping?: { key: string; label: string; cost: number };
  discount: number;
  benefits?: Experience["applied_benefits"];
  commercialNotices?: Experience["commercial_notices"];
  status: CartStatus;
}

export interface Message {
  displayRef?: import("../api/chat-protocol").ChatDisplayReference;
  id: string;
  role: "agent" | "user";
  text?: string;
  blocks?: ChatBlock[];
  quickReplies?: string[];
  paymentRetry?: PendingPayment;
  /** Server-owned stage; legacy local fallbacks must not intercept its replies. */
  checkoutStage?: string;
  timestamp: number;
}

interface CheckoutState {
  conversionActive?: boolean;
  fiscalRecipient: Record<string, unknown>;
  fiscalFields: string[] | null;
  fiscalActive: boolean;
  fiscalMode: "buyer" | "other";
  fiscalUpdating: boolean;
  collectionStage: string | null;
  collectionRequested: boolean;
  collectFiscalRecipient: (error: unknown) => boolean;
  requestCustomerCollection: (selection?: Pick<PendingPayment, "method" | "installments" | "chain" | "confirmedCartFingerprint">) => Promise<void>;
  shippingMode?: "standard" | "marketplace";
  status: CheckoutStatus;
  error: string | null;

  sessionId: string | null;
  api: CheckoutSession | null;

  brand: BrandConfig;
  agent: AgentConfig;
  merchantPaymentConfig: MerchantPaymentConfig;

  buyer: BuyerData;

  cart: CartState;

  messages: Message[];
  isTyping: boolean;
  chatRecovery: "blocked" | "checking" | null;
  chatResponseUnavailable: boolean;
  recoverChat: () => Promise<void>;
  channel: "chat" | "voice";

  paymentIntent: PaymentIntent | null;
  /** This order's explicit choice; never writes the buyer's saved preference. */
  selectedPaymentMethod: CheckoutPaymentMethod | null;
  pendingPriceReview: PendingPriceReview | null;
  paymentSubmitting: boolean;
  paymentPolling: boolean;
  paymentCreating: boolean;
  cartUpdating: boolean;
  cartError: string | null;
  /** Ephemeral refusals are scoped to the signed session and suggestion, not text. */
  staleCrossSellQuotes: Record<string, true>;
  preparedCrossSellQuotes: Record<string, NormalCheckoutCrossSellQuote>;
  crossSellQuoteGeneration: Record<string, number>;
  crossSellRecoveryRequired: boolean;

  triggerConfig: TriggerConfig | null;
  triggerMessages: Record<string, { message?: string; couponCode?: string }> | null;
  activeDiscount: { stage: DiscountStage; percent: number; couponCode?: string; message?: string } | null;
  progressiveDiscount: { enabled: boolean; stages: Record<string, number> } | null;
  advancedRules: AdvancedRule[];
  activeRuleActions: RuleAction[];
  /** Merchant hard cap on total discount percent. Coupon field hides once reached. */
  maxDiscountPercent: number;

  _pendingCrossSellBlock: ChatBlock | null;

  showBranding: boolean;
  policies: Experience["policies"];

  voiceEnabled: boolean;
  oneBuyClickPreferences: { shippingPreference: "fastest" | "cheapest"; paymentPreference: "pix" | "card" } | null;
  quickPurchaseStarted: boolean;
  quickPurchaseApplying: boolean;
  leadRegistered: boolean;
  pendingPayment: PendingPayment | null;

  init: (params: { embedToken: string; merchantId: string; cartRef?: string; apiBaseUrl: string; embedApiBaseUrl?: string; globalUserId?: string; buyerAccessToken?: string; onRefreshEmbedToken?: (previousEmbedToken: string) => Promise<string | null>; oneBuyClickPreferences?: { shippingPreference: "fastest" | "cheapest"; paymentPreference: "pix" | "card" }; initialChannel?: "chat" | "voice"; initialPaymentMethod?: "card" | "crypto"; paymentRevision?: number }) => Promise<void>;
  selectChannel: (channel: "chat" | "voice") => void;
  startQuickPurchase: () => Promise<void>;
  completeFormField: (field: string) => void;
  sendMessage: (text: string, voiceTurnToken?: string) => Promise<void>;
  /**
   * Continues the visual checkout after a Realtime `begin_checkout` tool call.
   * This can reveal the payment-method chooser, but cannot create an intent,
   * collect card data, or confirm a payment.
   */
  continueVoiceCheckout: (voiceTurnToken?: string) => Promise<void>;
  prepareCrossSell: (suggestionId: string, targets: NormalCheckoutCrossSellTargetSelection[]) => Promise<NormalCheckoutCrossSellQuote | null>;
  acceptCrossSell: (suggestionId: string, sku: string, quote?: NormalCheckoutCrossSellQuote, isCurrent?: () => boolean) => Promise<{ ok: boolean; error?: string; reviewRequired?: true; committedRequiresReview?: true }>;
  updateQty: (sku: string, quantity: number, variant?: string) => Promise<void>;
  removeCartItem: (sku: string, variant?: string) => Promise<void>;
  selectShipping: (option: Pick<ShippingOption, "key" | "label">) => Promise<boolean>;
  pay: (method: CheckoutPaymentMethod, installments?: number, confirmedCartFingerprint?: string) => Promise<void>;
  /** Cancels the pending intent before creating the buyer's newly chosen method. */
  changePaymentMethod: (method: CheckoutPaymentMethod) => Promise<void>;
  confirmUpdatedOrder: (fingerprint: string) => Promise<void>;
  registerLead: (input: LeadRegistrationInput) => Promise<{ ok: boolean; error?: string }>;
  selectCryptoChain: (chain: "polygon" | "base", confirmedCartFingerprint?: string) => Promise<void>;
  paymentCheck: object | null;
  checkPayment: () => Promise<void>;
  pollPayment: () => void;
  stopPolling: () => void;
  setActiveDiscount: (stage: DiscountStage, percent: number, couponCode?: string, message?: string) => void;
  dismissDiscount: () => void;
  applyProgressiveDiscount: (cartStatus: CartStatus) => Promise<void>;
  applyCouponCode: (code: string) => Promise<{ ok: boolean; error?: string }>;
  /** Advance from the coupon step to the payment methods block. */
  proceedToPayment: (methods?: Array<{ key: string; label: string; sub?: string }>) => void;
  evaluateAdvancedRules: () => void;
  resetSession: () => void;
}

let pollTimer: ReturnType<typeof setInterval> | null = null;

function priceReviewPatch(error: unknown, state: CheckoutState, payment: PendingPayment & { chain?: "polygon" | "base" }): Partial<CheckoutState> | undefined {
  if (!(error instanceof CheckoutApiError) || error.code !== "checkout_review_required") return undefined;
  const review = error.checkoutReview;
  const message: Message = { id: `price_review_${Date.now()}`, role: "agent", timestamp: Date.now(),
    text: review ? "O desconto deixou de estar disponível. Confira o novo total antes de continuar. Nenhum pagamento foi criado."
      : "As condições do pedido mudaram. Confira seu carrinho e o pagamento em andamento antes de continuar.",
    ...(review ? { blocks: [{ type: "checkout_price_review", data: { fingerprint: review.confirmation_fingerprint } }] } : {}) };
  return { pendingPriceReview: review ? { ...payment, review } : null,
    ...(review ? { paymentIntent: null, activeDiscount: null, cart: { ...state.cart, items: review.cart.items.map(item => ({ sku: item.sku, name: item.name,
      price: item.price, quantity: item.quantity, variant: item.variant })), total: review.cart.total,
      discount: review.cart.currentDiscount ?? 0, shipping: checkoutShippingFromExperience(review.shipping),
      serviceFee: review.service_fee_cents / 100, totalToPay: review.total_to_pay_cents / 100, status: "ready_to_pay" as const } } : {}),
    messages: [...state.messages, message] };
}

function recoveredMessages(state: ChatState, payment?: PaymentIntent): Message[] {
  const messages: Message[] = state.turns.map(turn => ({ id: `server_${turn.id}`, role: turn.role === "buyer" ? "user" : "agent",
    text: turn.text, timestamp: Date.parse(turn.occurred_at), displayRef: turn.display_ref,
    blocks: turn.blocks, checkoutStage: turn.checkout_stage }));
  if (payment) {
    const actionable = payment.status === "requires_action" ||
      (payment.method === "pix" && ["failed", "cancelled"].includes(payment.status));
    const type = payment.method === "pix" ? "pix_payment" : payment.method === "boleto" ? "boleto_payment"
      : payment.method === "crypto" ? "crypto_payment" : payment.invoice_url ? "hosted_card_payment" : "stripe_card";
    const text = payment.status === "approved" ? "Pagamento confirmado."
      : payment.method === "pix" && actionable ? "Pix"
      : payment.status === "failed" ? "O pagamento foi recusado."
      : payment.status === "cancelled" ? "Este pagamento foi cancelado."
      : payment.status === "refunded" ? "Este pagamento foi reembolsado."
      : actionable ? "Seu pagamento está disponível abaixo."
      : "Este pagamento está em contestação. Consulte a loja para acompanhar.";
    messages.push({ id: `payment_${payment.intent_id}`, role: "agent", text, timestamp: Date.now(),
      ...(actionable ? { blocks: [{ type, data: { ...payment } }] } : {}) });
  }
  return messages;
}
let wsCleanup: (() => void) | null = null;
const MAX_POLL_DURATION_MS = 24 * 60 * 60 * 1000;

/**
 * Narration fallback for interactive blocks. When the backend/LLM returns a
 * component block with no accompanying text, the agent would otherwise "drop"
 * a silent UI element. This maps each block type to a short line so the agent
 * always speaks when it shows something. Returns null for blocks that are
 * self-explanatory or purely structural (no narration needed).
 */
function narrateBlock(block: ChatBlock): string | null {
  const count = (block.data?.products as unknown[] | undefined)?.length;
  switch (block.type) {
    case "cross_sell":
      return count === 1
        ? "Separei um item que combina com sua compra:"
        : "Separei alguns itens que combinam com sua compra:";
    case "shipping_options":
      return "Escolha como prefere receber:";
    case "payment_methods":
      return "Como você prefere pagar?";
    case "pix_payment":
      return "Gerei seu código Pix. Escaneie o QR Code ou copie o código abaixo:";
    case "boleto_payment":
      return "Gerei seu boleto. Abra o link seguro para pagar:";
    case "crypto_chain_select":
      return "Escolha a rede para pagar com cripto:";
    case "crypto_payment":
      return "Envie o valor para o endereço abaixo para concluir o pagamento:";
    case "stripe_card":
      return "Preencha os dados do seu cartão para finalizar:";
    case "address_confirmation":
      return "Confirme seu endereço de entrega:";
    case "form_field":
    case "lead_capture":
      return null;
    case "offer_coupon":
      return "Tenho um cupom pra você:";
    case "order_summary":
    case "cart_summary":
      return "Aqui está o resumo do seu pedido:";
    case "order_confirmation":
      return "Pedido confirmado! Obrigada pela compra. 🎉";
    default:
      return null;
  }
}

/**
 * Pick agent text for a message: prefer the LLM/backend text when present;
 * otherwise narrate the first block that has a narration. Guarantees no
 * interactive component renders without the agent saying anything.
 */
function resolveAgentText(message: string | undefined, blocks: ChatBlock[]): string | undefined {
  if (message && message.trim().length > 0) return message;
  for (const block of blocks) {
    const narration = narrateBlock(block);
    if (narration) return narration;
  }
  return message;
}

/**
 * Derive UI blocks from the server-reported checkout stage when the backend
 * response carries only text (no blocks), including voice/free-text flows.
 */
function deriveBlocksFromStage(
  stage: string | undefined,
  state: { buyer: BuyerData; cart: CartState; merchantPaymentConfig: MerchantPaymentConfig },
  missingFields?: string[],
): ChatBlock[] | undefined {
  if (!stage) return undefined;

  // An explicit address correction overrides the complete address from the
  // previous order. Ask for the new CEP instead of confirming the old address.
  if (missingFields?.[0] === "CEP") {
    return [{ type: "form_field", data: { field: "cep", label: "CEP de entrega", placeholder: "00000-000" } }];
  }

  if (stage === "shipping" || stage === "delivery") {
    // Shipping includes CEP, confirmation, number, complement and freight.
    // Never derive another CEP field just because the address is incomplete.
    const next = missingFields?.[0];
    if (next === "número") {
      return [{ type: "form_field", data: { field: "address_number", label: "Número do endereço", placeholder: "Ex.: 100, apto 12" } }];
    }
    if (next?.includes("complemento")) {
      return [{ type: "form_field", data: { field: "address_complement", label: "Complemento", placeholder: "Ex.: apto 12 ou sem complemento" } }];
    }
    if (next === "frete" || next === "confirmar endereço") return [];
    if (state.cart.status === "shipping_calculated" || state.cart.status === "ready_to_pay") {
      return undefined;
    }
    const addr = state.buyer.address;
    const hasCompleteAddress = Boolean(addr?.zip && addr?.street && addr?.number && addr?.city && addr?.state);
    if (hasCompleteAddress && addr) {
      const addrLine = `${addr.street}, ${addr.number}${addr.complement ? ', ' + addr.complement : ''} - ${addr.city}/${addr.state}`;
      return [{ type: "address_confirmation", data: { address: addr, formatted: addrLine } }];
    }
    return [{ type: "form_field", data: { field: "cep", label: "CEP de entrega", placeholder: "00000-000" } }];
  }

  if (stage === "payment") {
    const methods = paymentChoicesForConfig(state.merchantPaymentConfig);
    return [{ type: "payment_methods", data: { methods } }];
  }

  return undefined;
}

function startPolling(): void {
  const { api, paymentIntent } = useCheckoutStore.getState();
  if (!api || !paymentIntent?.intent_id || pollTimer) return;
  const start = Date.now();
  pollTimer = setInterval(() => {
    const current = useCheckoutStore.getState();
    if (current.api !== api || current.paymentIntent?.intent_id !== paymentIntent.intent_id) return;
    if (Date.now() - start >= MAX_POLL_DURATION_MS) {
      current.stopPolling();
      if (paymentIntent.method === "pix") {
        useCheckoutStore.setState({ paymentIntent: { ...current.paymentIntent, verification: "paused" } });
      } else {
        current.resetSession();
      }
      return;
    }
    void current.checkPayment();
  }, 3000);
}
export function fiscalIdentityNeedsRegistration(state: Pick<CheckoutState, "fiscalMode" | "fiscalFields">): boolean {
  return state.fiscalMode === "buyer" && Boolean(state.fiscalFields?.some(field => ["name", "taxId", "email", "phone"].includes(field)));
}

export function fiscalDataBlocksPayment(state: Pick<CheckoutState, "fiscalMode" | "fiscalFields">): boolean {
  return Boolean(state.fiscalFields?.length) && !fiscalIdentityNeedsRegistration(state);
}

function collectionPaymentContext(state: CheckoutState) {
  return JSON.stringify([state.sessionId, state.shippingMode, state.cart.items, state.cart.total, state.cart.discount,
    state.cart.serviceFee, state.cart.shipping, state.cart.cashbackCents ?? 0, state.cart.commercialBenefitsVersion ?? 0]);
}

export const useCheckoutStore = create<CheckoutState>((set, get) => ({
  fiscalRecipient: {}, fiscalFields: null, fiscalActive: false, fiscalMode: "buyer", fiscalUpdating: false,
  collectionStage: null, collectionRequested: false,
  requestCustomerCollection: async selection => {
    const state = get();
    if (!state.api || !state.sessionId || state.isTyping || state.cartUpdating || state.fiscalUpdating || state.paymentCreating
      || state.paymentSubmitting || state.chatRecovery || state.api.requiresChatRecovery || state.status === "completed") return;
    if (selection) set({ pendingPayment: { ...selection, sessionId: state.sessionId, context: collectionPaymentContext(state) } });
    if (state.collectionRequested) return;
    set({ collectionRequested: true });
    await get().sendMessage("Quero continuar");
  },
  collectFiscalRecipient: error => {
    if (!(error instanceof CheckoutApiError) || error.code !== "fiscal_customer_data_required") return false;
    const fields = error.details?.fields?.length ? error.details.fields : ["name", "taxId"];
    set({ fiscalActive: true, fiscalMode: "buyer", fiscalFields: fields, paymentSubmitting: false, paymentCreating: false });
    void get().requestCustomerCollection();
    return true;
  },
  status: "loading",
  error: null,
  sessionId: null,
  api: null,
  brand: {},
  agent: {},
  merchantPaymentConfig: {},
  buyer: {},
  cart: { items: [], total: 0, serviceFee: 0, discount: 0, status: "awaiting" },
  messages: [],
  isTyping: false,
  chatRecovery: null,
  chatResponseUnavailable: false,
  channel: "chat",
  paymentIntent: null,
  selectedPaymentMethod: null,
  pendingPriceReview: null,
  paymentSubmitting: false,
  paymentPolling: false,
  paymentCheck: null,
  paymentCreating: false,
  cartUpdating: false,
  cartError: null,
  staleCrossSellQuotes: {},
  preparedCrossSellQuotes: {}, crossSellQuoteGeneration: {}, crossSellRecoveryRequired: false,
  triggerConfig: null,
  triggerMessages: null,
  activeDiscount: null,
  progressiveDiscount: null,
  advancedRules: [],
  activeRuleActions: [],
  maxDiscountPercent: 10,
  _pendingCrossSellBlock: null,
  showBranding: false,
  policies: {},
  voiceEnabled: false,
  oneBuyClickPreferences: null,
  quickPurchaseStarted: false,
  quickPurchaseApplying: false,
  leadRegistered: false,
  pendingPayment: null,

  init: async ({ embedToken, merchantId, cartRef, apiBaseUrl, embedApiBaseUrl, globalUserId, buyerAccessToken, onRefreshEmbedToken, oneBuyClickPreferences, initialChannel, initialPaymentMethod, paymentRevision }) => {
    try {
      const api = new CheckoutSession({ embedToken, merchantId, cartRef, apiBaseUrl, embedApiBaseUrl, globalUserId, buyerAccessToken, onRefreshEmbedToken, paymentRevision });
      get().stopPolling();
      set({ api, conversionActive: false, status: "loading", policies: {}, chatRecovery: null, chatResponseUnavailable: false, isTyping: false, messages: [], paymentIntent: null, selectedPaymentMethod: null,
        fiscalRecipient: {}, fiscalFields: null, fiscalActive: false, fiscalMode: "buyer", fiscalUpdating: false,
        collectionStage: null, collectionRequested: false,
        staleCrossSellQuotes: {}, preparedCrossSellQuotes: {}, crossSellQuoteGeneration: {}, crossSellRecoveryRequired: false,
        pendingPriceReview: null, paymentSubmitting: false, paymentCreating: false, quickPurchaseStarted: false, quickPurchaseApplying: false });

      const response = await api.start();
      if (get().api !== api) return;
      const exp = response.experience;

      const cartData = cartFromExperience(exp);
      const items = cartData.items;
      const total = cartData.total || items.reduce((sum, i) => sum + i.price * i.quantity, 0);

      const buyer = buyerFromExperience(exp);

      const rawBrand = exp?.brand ?? {};
      const theme = rawBrand.theme ?? {};
      const brand: BrandConfig = {
        trustBadges: rawBrand.trustBadges ?? theme.trustBadges,
        name: rawBrand.name ?? theme.name,
        subtitle: rawBrand.subtitle,
        logoUrl: rawBrand.logoUrl ?? theme.logoUrl ?? rawBrand.logo_url,
        accentColor: rawBrand.accentColor ?? theme.accentColor ?? rawBrand.accent_color,
        secondaryColor: theme.secondaryColor,
        backgroundColor: rawBrand.backgroundColor ?? theme.backgroundColor,
        textColor: rawBrand.textColor ?? theme.textColor,
        fontFamily: rawBrand.fontFamily ?? theme.fontFamily,
        fontDisplay: theme.fontDisplay,
        borderColor: theme.borderColor,
        borderRadius: rawBrand.borderRadius ?? theme.borderRadius,
        surfaceColor: theme.surfaceColor,
        surfaceElevatedColor: theme.surfaceElevatedColor,
        mutedTextColor: theme.mutedTextColor,
        successColor: theme.successColor,
        warningColor: theme.warningColor,
        mode: theme.mode,
        density: theme.density,
        backgroundImageUrl: rawBrand.backgroundImageUrl,
        favicon: rawBrand.favicon,
        agentAvatarUrl: rawBrand.agentAvatarUrl,
      };

      const agent: AgentConfig = {
        name: exp?.agent?.name ?? theme.agentName ?? rawBrand.agentName,
        greeting: exp?.agent?.greeting ?? rawBrand.agentGreeting,
        language: exp?.agent?.language,
      };

      set({
        sessionId: response.session_id,
        fiscalRecipient: response.fiscal?.recipient ?? {},
        fiscalActive: response.fiscal?.active === true,
        fiscalFields: response.fiscal?.active && response.fiscal.fields.length ? response.fiscal.fields : null,
        fiscalMode: response.fiscal?.mode ?? "buyer",
        fiscalUpdating: false,
        collectionStage: exp?.stage ?? null,
        collectionRequested: false,
        chatRecovery: api.requiresChatRecovery ? "blocked" : null,
        chatResponseUnavailable: !api.requiresChatRecovery && api.chatState?.request?.response_outcome === "withheld",
        brand,
        agent,
        buyer,
        merchantPaymentConfig: {
          stripeEnabled: exp?.paymentMethods?.card ?? exp?.stripeEnabled ?? rawBrand.stripeEnabled ?? false,
          paymentMethods: exp?.paymentMethods,
          cryptoPaymentsEnabled: exp?.cryptoPaymentsEnabled ?? rawBrand.cryptoPaymentsEnabled ?? false,
          cryptoPayments: exp?.cryptoPayments ?? rawBrand.cryptoPayments,
        },
        cart: {
          items,
          total,
          serviceFee: cartData.serviceFee,
          totalToPay: cartData.totalToPay,
          shipping: cartData.shipping,
          discount: cartData.discount,
          cashbackCents: cartData.cashbackCents,
          ...(cartData.commercialBenefitsVersion !== undefined ? { commercialBenefitsVersion: cartData.commercialBenefitsVersion } : {}),
          commercialNotices: cartData.commercialNotices,
          status: cartStatusFromExperience(exp!),
        },
        shippingMode: exp?.shipping_mode === "marketplace" ? "marketplace" : "standard",
        activeDiscount: activeDiscountFromNudge(exp?.commercial_nudge),
        status: "channel_gate",
        error: null,
        _pendingCrossSellBlock: crossSellBlockFromSuggestions(exp?.suggestedProducts),
        showBranding: exp?.rules?.showBranding ?? false,
        policies: exp?.policies ?? {},
        voiceEnabled: (exp?.rules as { voiceEnabled?: boolean } | undefined)?.voiceEnabled ?? false,
        oneBuyClickPreferences: oneBuyClickPreferences ?? null,
        leadRegistered: hasCompleteLead(buyer),
        pendingPayment: null,
      });

      initTracking(api, response.session_id);
      void trackEvent("checkout_started");

      // OneBuyClick already knows the buyer's intent and preference. The chat
      // opens immediately and asks only for data still required by checkout.
      if (oneBuyClickPreferences || initialChannel) {
        const voiceAvailable = (exp?.rules as { voiceEnabled?: boolean } | undefined)?.voiceEnabled === true;
        get().selectChannel(initialChannel === "voice" && voiceAvailable ? "voice" : "chat");
      }
      if (oneBuyClickPreferences) void get().startQuickPurchase();
      // The buyer selected card in the native WhatsApp menu and opened its
      // secure CTA. Keep the current checkout and use the normal provider API.
      // PAN/CVV collection and actual payment confirmation remain with Stripe.
      else if (initialChannel === "chat" && initialPaymentMethod === "card") await get().pay("credito");
      else if (initialChannel === "chat" && initialPaymentMethod === "crypto") await get().pay("crypto");

      try {
        const settingsRes = await fetch(
          `${apiBaseUrl}/checkout-settings/widget-config?merchantId=${encodeURIComponent(merchantId)}`
        );
        if (settingsRes.ok) {
          const settings = await settingsRes.json();
          set({
            triggerConfig: {
              enabledTriggers: (settings.enabledTriggers ?? []) as TriggerName[],
              cooldownMs: (settings.cooldownSeconds ?? 120) * 1000,
              maxInterventions: settings.maxInterventionsPerSession ?? 3,
              idleSeconds: settings.idleSeconds ?? 300,
            },
            triggerMessages: settings.triggerMessages ?? null,
            progressiveDiscount: settings.progressiveDiscount ?? null,
            advancedRules: settings.advancedRules ?? [],
            maxDiscountPercent: settings.maxDiscountPercent ?? 10,
          });
        }
      } catch {
        /* silent — triggers are non-critical */
      }
    } catch (error) {
      set({ status: "error", error: checkoutStartErrorMessage(error) });
    }
  },

  selectChannel: (_channel) => {
    void trackEvent("channel_selected", { channel: _channel });

    const { cart, _pendingCrossSellBlock } = get();

    const welcomeText = cart.items.length > 0
      ? `Vi que você tem ${cart.items.length} ${cart.items.length === 1 ? 'item' : 'itens'} no carrinho. Vamos finalizar sua compra?`
      : `Olá, estou aqui para te ajudar a encontrar o produto ideal.`;

    const messages: Message[] = get().oneBuyClickPreferences
      ? []
      : [{
          id: "welcome",
          role: "agent",
          text: welcomeText,
          quickReplies: ["Vamos prosseguir", "Quero voltar"],
          timestamp: Date.now(),
        }];

    if (_pendingCrossSellBlock) {
      messages.push({
        id: "cross_sell_start",
        role: "agent",
        text: resolveAgentText(undefined, [_pendingCrossSellBlock]) ?? undefined,
        blocks: [_pendingCrossSellBlock],
        timestamp: Date.now() + 1,
      });
    }

    set({
      status: "active",
      channel: _channel,
      messages: get().api?.chatState?.turns.length ? recoveredMessages(get().api!.chatState!) : messages,
      _pendingCrossSellBlock: null,
    });
  },

  startQuickPurchase: async () => {
    const { api, cart, buyer, oneBuyClickPreferences, quickPurchaseStarted } = get();
    if (!api || get().crossSellRecoveryRequired || api.requiresCrossSellReconciliation || !oneBuyClickPreferences || quickPurchaseStarted || get().cartUpdating || get().paymentCreating) return;
    set({ quickPurchaseStarted: true, quickPurchaseApplying: true });
    try {
      if (cart.items.length === 0) {
        set((state) => ({
          messages: [...state.messages, {
            id: `quick_purchase_empty_${Date.now()}`,
            role: "agent",
            text: "Seu carrinho está vazio. Escolha um produto para usar a compra rápida.",
            timestamp: Date.now(),
          }],
        }));
        return;
      }

      // The server may already have resolved delivery (including no delivery
      // for a service). Do not fetch freight just to apply a saved preference.
      if (cart.status === "ready_to_pay") {
        await get().pay(oneBuyClickPreferences.paymentPreference === "pix" ? "pix" : "credito");
        return;
      }

      const hasCompleteAddress = Boolean(buyer.address?.zip && buyer.address.street && buyer.address.number && buyer.address.city && buyer.address.state);
      if (!hasCompleteAddress) {
        await get().sendMessage("Vamos prosseguir");
        return;
      }

      set((state) => ({
        messages: [...state.messages, {
          id: `quick_purchase_start_${Date.now()}`,
          role: "agent",
          text: `Aplicando sua preferência de frete ${oneBuyClickPreferences.shippingPreference === "cheapest" ? "mais econômico" : "mais rápido"} e pagamento por ${oneBuyClickPreferences.paymentPreference === "pix" ? "Pix" : "cartão"}.`,
          timestamp: Date.now(),
        }],
      }));

      if (!cart.shipping) {
        let option: ShippingOption | undefined;
        try {
          option = chooseQuickPurchaseShipping(
            await api.fetchShippingQuote(buyer.address?.zip),
            oneBuyClickPreferences.shippingPreference,
          );
        } catch {
          option = undefined;
        }
        const shippingSelected = option ? await get().selectShipping(option) : false;
        if (!shippingSelected) {
          await get().sendMessage("Vamos prosseguir");
          return;
        }
      }

      await get().pay(oneBuyClickPreferences.paymentPreference === "pix" ? "pix" : "credito");
    } finally {
      set({ quickPurchaseApplying: false });
    }
  },

  completeFormField: (field) => {
    set((state) => ({
      messages: state.messages.map((message) => ({
        ...message,
        blocks: message.blocks?.filter((block) => block.type !== "form_field" || block.data?.field !== field),
      })),
    }));
  },

  sendMessage: async (text, voiceTurnToken) => {
    const latestAgent = [...get().messages].reverse().find((message) => message.role === "agent");
    const paymentStage = Boolean(get().paymentIntent || get().cart.status === "ready_to_pay"
      || latestAgent?.checkoutStage === "payment" || latestAgent?.checkoutStage === "payment_pending");
    const editSection = text.trim().toLowerCase() === "voltar" && paymentStage ? "payment" : checkoutEditIntent(text);
    if (get().status === "completed" || get().isTyping || get().fiscalUpdating || get().chatRecovery || ((get().crossSellRecoveryRequired || get().api?.requiresCrossSellReconciliation || get().api?.requiresChatRecovery) && !editSection) || get().paymentSubmitting || get().paymentCreating) return;
    const explicitPayment = paymentMethodForQuickReply(text);
    if ((editSection || explicitPayment) && pixNeedsVerification(get().paymentIntent)) {
      await get().checkPayment();
      return;
    }
    if (explicitPayment && (get().paymentIntent || get().cart.status === "ready_to_pay"
      || (get().selectedPaymentMethod && get().cart.shipping)
      || latestAgent?.checkoutStage === "payment" || latestAgent?.checkoutStage === "payment_pending"
      || latestAgent?.blocks?.some((block) => block.type === "payment_methods"))) {
      await get().changePaymentMethod(explicitPayment);
      return;
    }
    const lastPaymentMessage = [...get().messages].reverse().find(message => message.role === "agent");
    if (text.trim().toLowerCase() === "tentar novamente" && lastPaymentMessage?.paymentRetry) {
      const retry = lastPaymentMessage.paymentRetry;
      await get().pay(retry.method, retry.installments);
      return;
    }
    if (text === "Quero voltar") {
      window.history.back();
      return;
    }

    const { api } = get();
    if (!api || get().cartUpdating) return;

    const latest = [...get().messages].reverse().find(message => message.role === "agent");
    if (editSection && (get().crossSellRecoveryRequired || get().paymentIntent || latest?.checkoutStage === "payment_pending"
      || (editSection !== "coupon" && (get().cart.shipping || paymentStage)))) {
      set({ isTyping: true });
      try {
        const intent = get().paymentIntent;
        const experience = await api.reopenCheckout(editSection, intent?.pix_recovery ? intent.intent_id : undefined);
        if (get().api !== api || get().status === "completed") return;
        get().stopPolling();
        set(state => ({ paymentIntent: null, pendingPriceReview: null, pendingPayment: null, activeDiscount: null,
          crossSellRecoveryRequired: false, preparedCrossSellQuotes: {}, crossSellQuoteGeneration: {},
          cart: { ...cartFromExperience(experience), status: cartStatusFromExperience(experience) },
          messages: retireCheckoutControls(state.messages),
          isTyping: false }));
      } catch {
        set(state => ({ isTyping: false, messages: [...state.messages, { id: `edit_error_${Date.now()}`, role: "agent",
          text: "Ainda não foi possível liberar a alteração. Preciso confirmar que o pagamento anterior foi cancelado. Tente novamente em instantes.", timestamp: Date.now() }] }));
        return;
      }
    }
    if (editSection === "payment" && ["ready_to_pay", "shipping_calculated"].includes(get().cart.status)) {
      set(state => ({ messages: [...state.messages, { id: `user_edit_${Date.now()}`, role: "user", text, timestamp: Date.now() }] }));
      get().proceedToPayment();
      return;
    }
    const { messages } = get();

    const userMsg: Message = {
      id: `user_${Date.now()}`,
      role: "user",
      text,
      timestamp: Date.now(),
    };
    set({ messages: [...messages, userMsg], isTyping: true, chatResponseUnavailable: false });

    const normalizedConfirm = text.trim().toLowerCase().replace(/[.!?,;]+$/, "");
    const isAddrConfirm = ["sim", "correto", "confirmo", "certo", "isso", "é esse", "esse mesmo"].includes(normalizedConfirm);
    const collectingFiscalCustomer = get().fiscalActive && (get().collectionStage === "data_collection" || Boolean(get().fiscalFields?.length));
    if (isAddrConfirm && !collectingFiscalCustomer) {
      const lastAgentMsg = [...messages].reverse().find((m) => m.role === "agent");
      if (!lastAgentMsg?.checkoutStage && lastAgentMsg?.blocks?.some((b) => b.type === "address_confirmation")) {
        const { buyer } = get();
        const zip = buyer.address?.zip;
        if (!zip) {
          set((s) => ({
            messages: [...s.messages, {
              id: `agent_${Date.now()}`,
              role: "agent",
              text: "Para calcular o frete, preciso do seu CEP.",
              blocks: [{ type: "form_field", data: { field: "cep", label: "CEP de entrega", placeholder: "00000-000" } }],
              timestamp: Date.now(),
            }],
            isTyping: false,
          }));
          return;
        }
        let shippingOptions: Array<{ key: string; label: string; tag: string; sub: string; cost: number }> = [];
        try {
          shippingOptions = await api.fetchShippingQuote(zip);
        } catch (err) {
          console.error("[WIDGET] fetchShippingQuote failed", err);
        }
        const validOptions = shippingOptions.filter((o) => o && o.key && o.label);
        if (validOptions.length === 0) {
          set((s) => ({
            messages: [...s.messages, {
              id: `agent_${Date.now()}`, role: "agent",
              text: "Não consegui calcular o frete agora. Tente novamente.",
              quickReplies: ["Tentar novamente"], timestamp: Date.now(),
            }],
            isTyping: false,
          }));
          return;
        }
        set((s) => ({
          messages: [...s.messages, {
            id: `agent_${Date.now()}`, role: "agent",
            text: "Perfeito! Agora escolha como prefere receber:",
            blocks: [{ type: "shipping_options", data: { options: validOptions } }],
            timestamp: Date.now(),
          }],
          isTyping: false,
        }));
        return;
      }
    }

    const lastAgentMessage = [...messages].reverse().find((message) => message.role === "agent");
    if (text.startsWith("Entrega ·") && !lastAgentMessage?.checkoutStage && !collectingFiscalCustomer) {
      const { merchantPaymentConfig } = get();
      const methods = paymentChoicesForConfig(merchantPaymentConfig);
      set((s) => ({
        messages: [...s.messages, {
          id: `agent_${Date.now()}`, role: "agent",
          text: "Frete selecionado! Tem um cupom de desconto?",
          blocks: [{ type: "coupon_input", data: { methods } }],
          timestamp: Date.now(),
        }],
        isTyping: false,
        cart: { ...s.cart, status: "shipping_calculated" },
      }));
      return;
    }

    try {
      const res = await api.chat(text, voiceTurnToken);
      if (get().api !== api) return;

      // Only use this offline fallback when the signed checkout service did
      // not report a stage. A real `payment` stage must reach the generic
      // handling below so voice can show the visual payment choices.
      if ((!res.blocks || res.blocks.length === 0) && !res.stage && text === "Vamos prosseguir") {
        const { buyer } = get();

        const addr = buyer.address;
        const hasCompleteAddress = Boolean(
          addr?.zip && addr?.street && addr?.number && addr?.city && addr?.state
        );

        if (!hasCompleteAddress || !addr) {
          const zipMsg: Message = {
            id: `agent_${Date.now()}`,
            role: "agent",
            text: "Para calcular o frete, preciso do seu CEP.",
            blocks: [{ type: "form_field", data: { field: "cep", label: "CEP de entrega", placeholder: "00000-000" } }],
            timestamp: Date.now(),
          };
          set((s) => ({ messages: [...s.messages, zipMsg], isTyping: false }));
          return;
        }

        const addrLine = `${addr.street}, ${addr.number}${addr.complement ? ', ' + addr.complement : ''} - ${addr.city}/${addr.state}`;
        const confirmMsg: Message = {
          id: `agent_${Date.now()}`,
          role: "agent",
          text: `Localizei seu endereço: ${addrLine}. Está correto?`,
          blocks: [{ type: "address_confirmation", data: { address: addr, formatted: addrLine } }],
          quickReplies: ["Sim", "Não"],
          timestamp: Date.now(),
        };
        set((s) => ({ messages: [...s.messages, confirmMsg], isTyping: false }));
        return;
      }

      if (!res.stage && text === "Não" && messages.length > 0) {
        const lastAgentMsg = [...messages].reverse().find((m) => m.role === "agent");
        if (lastAgentMsg?.blocks?.some((b) => b.type === "address_confirmation")) {
          const zipMsg: Message = {
            id: `agent_${Date.now()}`,
            role: "agent",
            text: "Sem problema. Informe o CEP de entrega:",
            blocks: [{ type: "form_field", data: { field: "cep", label: "CEP de entrega", placeholder: "00000-000" } }],
            timestamp: Date.now(),
          };
          set((s) => ({ messages: [...s.messages, zipMsg], isTyping: false }));
          return;
        }
      }

      const { buyer, cart, merchantPaymentConfig } = get();
      const updatedBuyer = mergeBuyer(buyer, buyerFromExperience(res.experience));
      const experienceShipping = checkoutShippingFromExperience(res.experience?.shipping);
      const baseBlocks = res.blocks && res.blocks.length > 0
        ? res.blocks
        : (deriveBlocksFromStage(res.stage ?? res.experience?.stage, { buyer: updatedBuyer, cart, merchantPaymentConfig }, res.missing_fields) ?? []);
      const crossSellBlock = crossSellBlockFromSuggestions(res.experience?.suggestedProducts);
      const responseBlocks = crossSellBlock
        ? [...baseBlocks, crossSellBlock]
        : baseBlocks;
      const fiscalResponseBlocks = get().fiscalActive
        ? responseBlocks.filter(block => block.type !== "lead_capture") : responseBlocks;
      const mergedBlocks = get().paymentIntent
        ? fiscalResponseBlocks.filter(block => !["payment_methods", "coupon_input", "shipping_options", "address_confirmation", "form_field"].includes(block.type))
        : fiscalResponseBlocks;
      const agentText = resolveAgentText(res.message, mergedBlocks);
      const agentMsg: Message = {
        displayRef: agentText === res.message ? res.display_ref : undefined,
        id: `agent_${Date.now()}`,
        role: "agent",
        text: agentText,
        blocks: mergedBlocks,
        quickReplies: res.quick_replies ?? res.experience?.copy?.quick_replies,
        checkoutStage: res.stage,
        timestamp: Date.now(),
      };
      set((s) => ({
        messages: [...s.messages, agentMsg],
        buyer: updatedBuyer,
        leadRegistered: hasCompleteLead(updatedBuyer) && (!s.fiscalActive || (res.stage ?? res.experience?.stage) !== "data_collection"),
        collectionStage: res.stage ?? res.experience?.stage ?? s.collectionStage,
        collectionRequested: s.fiscalActive && ["data_collection", "shipping"].includes(res.stage ?? res.experience?.stage ?? ""),
        isTyping: false,
        cart: res.experience?.items && res.experience.totals ? { ...s.cart, ...cartFromExperience(res.experience),
          shipping: experienceShipping, status: cartStatusFromExperience({ ...res.experience, stage: res.stage ?? res.experience.stage }) } : s.cart,
        ...(res.experience?.items && res.experience.totals ? { activeDiscount: activeDiscountFromNudge(res.experience.commercial_nudge) } : {}),
      }));

      // The signed checkout service is authoritative for its stage. Keep the
      // local state in sync so voice can reveal only the visual payment-method
      // chooser after delivery is already resolved. A payment intent remains
      // exclusively behind an explicit visual payment-method action.
      if (res.stage === "payment") {
        set((s) => ({
          cart: {
            ...s.cart,
            status: s.cart.status === "ready_to_pay" ? "ready_to_pay" : "shipping_calculated",
          },
        }));
      }

      const commercialBenefitsVersion = commercialBenefitsVersionFromExperience(res.experience);
      if (commercialBenefitsVersion !== undefined && get().shippingMode !== "marketplace") {
        set(state => ({ cart: { ...state.cart, commercialBenefitsVersion },
          ...(res.experience && Object.hasOwn(res.experience, "commercial_nudge") ? { activeDiscount: activeDiscountFromNudge(res.experience.commercial_nudge) } : {}) }));
      }

      const cartBlock = res.blocks?.find((b) => b.type === "cart_summary");
      if (cartBlock?.data) {
        const items = (cartBlock.data.items as CartItem[]) || [];
        const total = (cartBlock.data.total as number) || 0;
        set((s) => ({
          cart: { ...s.cart, items, total, totalToPay: undefined, discount: (cartBlock.data!.discount as number) || 0 },
        }));
      }

      const shippingConfirm = res.blocks?.find((b) => b.type === "shipping_confirmed");
      if (shippingConfirm?.data) {
        set((s) => ({
          cart: {
            ...s.cart,
            totalToPay: undefined,
            status: "shipping_calculated",
            shipping: shippingConfirm.data as { key: string; label: string; cost: number },
          },
        }));
      }

      const pixBlock = res.blocks?.find((b) => b.type === "pix_payment");
      if (pixBlock?.data) {
        set((s) => ({
          cart: { ...s.cart, status: "ready_to_pay" },
          paymentIntent: {
            intent_id: (pixBlock.data!.intent_id as string) || "",
            method: "pix",
            status: "pending",
            pix_code: pixBlock.data!.pix_code as string | undefined,
            pix_qr_url: pixBlock.data!.pix_qr_url as string | undefined,
            expires_at_unix: pixBlock.data!.expires_at_unix as number | undefined,
            amount_cents: pixBlock.data!.amount_cents as number | undefined,
          },
        }));
      }

      const orderBlock = res.blocks?.find((b) => b.type === "order_confirmation");
      if (orderBlock) {
        set({ status: "completed", cart: { ...get().cart, status: "paid" } });
      }
      if (get().fiscalActive) {
        const pending = get().pendingPayment;
        if (pending?.context && (pending.sessionId !== get().sessionId || pending.context !== collectionPaymentContext(get()))) {
          set({ pendingPayment: null });
        }
        if ((res.stage ?? res.experience?.stage) === "payment" && get().leadRegistered && get().status !== "completed") {
          set({ fiscalUpdating: true });
          try {
            const fiscal = await api.prepareFiscalRecipient("buyer");
            if (get().api !== api) return;
            set({ fiscalRecipient: fiscal.recipient, fiscalFields: fiscal.fields.length ? fiscal.fields : null,
              fiscalActive: fiscal.active, fiscalMode: fiscal.mode });
          } finally { if (get().api === api) set({ fiscalUpdating: false }); }
          const selection = get().pendingPayment;
          if (selection && !get().paymentIntent && !api.chatState?.payment_intent_id && !get().fiscalFields?.length
            && selection.sessionId === get().sessionId && selection.context === collectionPaymentContext(get())) {
            set({ pendingPayment: null });
            if (selection.chain) await get().selectCryptoChain(selection.chain, selection.confirmedCartFingerprint);
            else await get().pay(selection.method, selection.installments, selection.confirmedCartFingerprint);
          }
        }
      }
    } catch (err) {
      if (get().api !== api) return;
      set({ collectionRequested: false });
      if (api.usesDurableChat) {
        // Never run legacy shipping/payment fallbacks for an uncertain request.
        set({ isTyping: false, chatRecovery: "blocked" });
        return;
      }
      console.error("[WIDGET-CHAT] embed/chat failed:", err);
      if (isMerchantSalesSuspendedError(err)) {
        set({ status: "error", error: MERCHANT_SALES_SUSPENDED_MESSAGE, isTyping: false });
        return;
      }
      const chatError = checkoutChatErrorMessage(err);
      if (chatError) {
        set((state) => ({
          messages: [...state.messages, {
            id: `error_${Date.now()}`,
            role: "agent",
            text: chatError,
            timestamp: Date.now(),
          }],
          isTyping: false,
        }));
        return;
      }
      const { cart, buyer, merchantPaymentConfig } = get();
      if (text === "Vamos prosseguir" && cart.items.length > 0) {
        const address = buyer.address;
        const zip = address?.zip;
        const hasCompleteAddress = Boolean(
          address?.zip && address.street && address.number && address.city && address.state,
        );
        if (!hasCompleteAddress || !zip) {
          set((s) => ({
            messages: [...s.messages, {
              id: `agent_${Date.now()}`,
              role: "agent",
              text: "Para calcular o frete, preciso do seu CEP e endereço de entrega.",
              blocks: [{ type: "form_field", data: { field: "cep", label: "CEP de entrega", placeholder: "00000-000" } }],
              timestamp: Date.now(),
            }],
            isTyping: false,
          }));
          return;
        }
        try {
          const shippingOptions = await api.fetchShippingQuote(zip);
          if (shippingOptions.length > 0) {
            const shippingMsg: Message = {
              id: `agent_${Date.now()}`,
              role: "agent",
              text: "Escolha como prefere receber:",
              blocks: [{ type: "shipping_options", data: { options: shippingOptions } }],
              timestamp: Date.now(),
            };
            set((s) => ({ messages: [...s.messages, shippingMsg], isTyping: false }));
            return;
          }
        } catch { /* truly offline */ }
      }
      if (cart.status === "shipping_calculated" || cart.status === "ready_to_pay") {
        const payBlocks = deriveBlocksFromStage("payment", { buyer, cart, merchantPaymentConfig });
        if (payBlocks) {
          const payMsg: Message = {
            id: `agent_${Date.now()}`,
            role: "agent",
            text: "Escolha como prefere pagar:",
            blocks: payBlocks,
            timestamp: Date.now(),
          };
          set((s) => ({ messages: [...s.messages, payMsg], isTyping: false }));
          return;
        }
      }
      const errorMsg: Message = {
        id: `error_${Date.now()}`,
        role: "agent",
        text: "Não consegui conectar ao servidor. Tente novamente.",
        quickReplies: ["Tentar novamente"],
        timestamp: Date.now(),
      };
      set((s) => ({ messages: [...s.messages, errorMsg], isTyping: false }));
    }
  },

  recoverChat: async () => {
    const { api, chatRecovery, isTyping } = get();
    if (!api || chatRecovery === "checking" || isTyping) return;
    set({ chatRecovery: "checking" });
    try {
      const state = await api.recoverChat();
      const payment = await api.readChatPayment(state);
      if (get().api !== api) return;
      get().stopPolling();
      set({ messages: recoveredMessages(state, payment), paymentIntent: payment ?? null, chatRecovery: null, isTyping: false,
        chatResponseUnavailable: state.request?.response_outcome === "withheld",
        ...(payment ? { cart: { ...get().cart, totalToPay: payment.amount_cents! / 100,
          // Approval certifies payment. It does not certify fulfillment/order completion.
          status: payment.status === "approved" ? "paid" : "ready_to_pay" } } : {}) });
    } catch {
      if (get().api === api) set({ chatRecovery: "blocked", isTyping: false });
    }
  },

  continueVoiceCheckout: async (voiceTurnToken) => {
    if (get().chatRecovery || get().api?.requiresChatRecovery) return;
    const before = get().cart.status;
    if (before === "ready_to_pay") return;
    if (before === "shipping_calculated") {
      get().proceedToPayment();
      return;
    }

    // This goes through the signed checkout conversation. It can ask for the
    // next delivery detail, but cannot reach payment until the backend has
    // reported the payment stage.
    await get().sendMessage("Vamos prosseguir", voiceTurnToken);
    if (get().cart.status === "shipping_calculated") {
      get().proceedToPayment();
    }
  },

  prepareCrossSell: async (suggestionId, targets) => {
    const { api, cartUpdating, paymentSubmitting, paymentCreating, status, crossSellRecoveryRequired } = get();
    if (!api || cartUpdating || paymentSubmitting || paymentCreating || status === "completed" || crossSellRecoveryRequired) return null;
    const key = crossSellSelectionKey(api.currentMerchantId, api.currentSessionId, suggestionId, targets);
    const suggestionKey = crossSellQuotationKey(api.currentMerchantId, api.currentSessionId, suggestionId);
    const generation = (get().crossSellQuoteGeneration[key] ?? 0) + 1;
    set(state => ({ crossSellQuoteGeneration: { ...state.crossSellQuoteGeneration, [key]: generation } }));
    try {
      const quote = await api.quoteCrossSell(suggestionId, targets);
      if (get().api !== api || get().crossSellRecoveryRequired || get().crossSellQuoteGeneration[key] !== generation) return null;
      set(state => {
        const stale = { ...state.staleCrossSellQuotes }, priorStale = Boolean(stale[suggestionKey]); delete stale[suggestionKey];
        const retained = Object.fromEntries(Object.entries(state.preparedCrossSellQuotes).filter(([, prior]) => {
          const sameSuggestion = crossSellQuotationKey(prior.merchantId, prior.sessionId, prior.suggestionId) === suggestionKey;
          return !sameSuggestion || !priorStale && crossSellSelectionKey(prior.merchantId, prior.sessionId, prior.suggestionId,
            prior.pricing.targets.map(target => ({ sku: target.sku, variant_id: target.variantId, quantity: target.acceptedQuantity,
              selected_option_item_ids: target.selectedOptionItemIds }))) !== key;
        }));
        return { preparedCrossSellQuotes: { ...retained, [crossSellPreparedQuoteKey(quote)]: quote }, staleCrossSellQuotes: stale };
      });
      return quote;
    } catch { return null; }
  },

  acceptCrossSell: async (suggestionId, sku, displayedQuote, isCurrent = () => true) => {
    const { api, cartUpdating, status } = get();
    if (!api || !isCurrent() || cartUpdating || get().paymentSubmitting || get().paymentCreating || get().crossSellRecoveryRequired || status === "completed") {
      return { ok: false, error: "checkout_unavailable" };
    }
    const quoteKey = crossSellQuotationKey(api.currentMerchantId, api.currentSessionId, suggestionId);
    if (get().staleCrossSellQuotes[quoteKey]) {
      set({ cartError: CROSS_SELL_REVIEW_REQUIRED_MESSAGE });
      return { ok: false, error: CROSS_SELL_REVIEW_REQUIRED_MESSAGE, reviewRequired: true };
    }
    if (!displayedQuote || get().preparedCrossSellQuotes[crossSellPreparedQuoteKey(displayedQuote)] !== displayedQuote) return { ok: false, error: CROSS_SELL_REVIEW_REQUIRED_MESSAGE, reviewRequired: true };
    set({ cartUpdating: true, cartError: null, pendingPriceReview: null });
    try {
      const response = await api.acceptCrossSell(suggestionId, sku, displayedQuote, () => get().api === api && isCurrent());
      if (get().api !== api) return { ok: false, error: "checkout_unavailable" };
      if (response.projection_status === "requires_review") {
        set({ crossSellRecoveryRequired: true, cartError: CROSS_SELL_COMMITTED_REVIEW_MESSAGE });
        return { ok: false, error: CROSS_SELL_COMMITTED_REVIEW_MESSAGE, committedRequiresReview: true };
      }
      const cart = cartFromExperience(response.experience);
      get().stopPolling();
      set((state) => ({
        cart: { ...cart, status: cartStatusFromExperience(response.experience) },
        checkoutStage: response.experience.stage,
        activeDiscount: activeDiscountFromNudge(response.experience?.commercial_nudge),
        paymentIntent: null,
        preparedCrossSellQuotes: {}, crossSellQuoteGeneration: {},
        messages: response.agent_turn?.text
          ? [...state.messages, {
              id: `cross_sell_${Date.now()}`,
              role: "agent" as const,
              text: response.agent_turn.text,
              timestamp: Date.now(),
            }]
          : state.messages,
      }));
      void trackEvent("cross_sell_accepted", { sku });
      return { ok: true };
    } catch (cause: unknown) {
      if (get().api !== api) return { ok: false, error: "checkout_unavailable" };
      const reviewRequired = cause instanceof CheckoutApiError && cause.operation === "cross_sell_accept"
        && cause.status === 422 && cause.code === "cross_sell_quote_review_required";
      const error = reviewRequired ? CROSS_SELL_REVIEW_REQUIRED_MESSAGE : CROSS_SELL_UNCERTAIN_MESSAGE;
      set(state => ({ cartError: error, crossSellRecoveryRequired: !reviewRequired, ...(reviewRequired
        ? { staleCrossSellQuotes: { ...state.staleCrossSellQuotes, [quoteKey]: true as const } } : {}) }));
      return reviewRequired ? { ok: false, error, reviewRequired: true } : { ok: false, error };
    } finally {
      if (get().api === api) set({ cartUpdating: false });
    }
  },

  updateQty: async (sku, quantity, variant) => {
    const { api, cartUpdating, status } = get();
    if (!api || get().crossSellRecoveryRequired || api.requiresCrossSellReconciliation || cartUpdating || get().paymentSubmitting || status === "completed") return;
    set({ cartUpdating: true, cartError: null, pendingPriceReview: null });
    try {
      const response = await api.updateCartItemQty(sku, quantity, variant);
      const cart = cartFromExperience(response.experience);
      get().stopPolling();
      set((state) => ({
        cart: { ...cart, status: "awaiting" },
        activeDiscount: activeDiscountFromNudge(response.experience?.commercial_nudge),
        paymentIntent: null,
        messages: [
          ...state.messages.map(message => ({ ...message, blocks: message.blocks?.filter(block => !["pix_payment", "boleto_payment", "stripe_card", "crypto_payment", "crypto_chain_select", "shipping_options", "payment_methods", "coupon_input"].includes(block.type)) })),
          { id: `cart_${Date.now()}`, role: "agent" as const, text: cart.items.length ? "Carrinho atualizado. Vamos confirmar o frete antes do pagamento." : "Produto removido. Seu carrinho está vazio.", timestamp: Date.now() },
        ],
      }));
      void trackEvent(quantity === 0 ? "item_removed" : "item_quantity_updated", { sku, new_qty: quantity });
    } catch {
      set({ cartError: "Não foi possível atualizar o carrinho. Seus itens foram mantidos; tente novamente." });
    } finally {
      set({ cartUpdating: false });
    }
  },

  removeCartItem: async (sku, variant) => {
    await get().updateQty(sku, 0, variant);
  },

  selectShipping: async (option) => {
    const { api } = get();
    if (!api || get().crossSellRecoveryRequired || api.requiresCrossSellReconciliation || get().cartUpdating || get().paymentSubmitting) return false;
    set({ cartUpdating: true, cartError: null, pendingPriceReview: null });
    console.log('[WIDGET-DBG] selectShipping called', { key: option.key });
    try {
      const result = await api.selectShipping(option.key);
      const cost = result.shipping?.customerPrice;
      if (typeof cost !== "number" || !Number.isFinite(cost) || cost < 0) {
        throw new Error("embed_shipping_invalid_price");
      }
      console.log('[WIDGET-DBG] selectShipping success', { key: option.key, result });
      set((s) => ({
        cart: {
          ...s.cart,
          totalToPay: checkoutTotalWithServiceFee({
            subtotal: s.cart.total,
            shipping: cost,
            discount: s.cart.discount,
            cashbackCents: s.cart.cashbackCents,
            serviceFee: s.cart.serviceFee,
          }),
          shipping: {
            key: option.key,
            label: option.label,
            // customerPrice is in reais (major units); cart.total and the
            // SmartCart formatter also work in reais, so keep the same unit.
            // Multiplying by 100 here inflated shipping and the total 100x.
            cost,
          },
          status: "shipping_calculated",
        },
      }));
      void trackEvent("shipping_option_selected", { key: option.key });
      return true;
    } catch (err) {
      console.error('[WIDGET-DBG] selectShipping failed', { key: option.key, error: err });
      const errorMsg: Message = {
        id: `error_${Date.now()}`,
        role: "agent",
        text: "Não foi possível confirmar o frete. Tente novamente.",
        quickReplies: ["Tentar novamente"],
        timestamp: Date.now(),
      };
      set((s) => ({ messages: [...s.messages, errorMsg] }));
      return false;
    } finally {
      set({ cartUpdating: false });
    }
  },

  registerLead: async (input) => {
    const { api, pendingPayment } = get();
    if (!api) return { ok: false, error: "Sessão não iniciada" };

    const buyer: LeadRegistrationInput = {
      name: input.name.trim(),
      email: input.email.trim().toLowerCase(),
      phone: input.phone.replace(/\D/g, ""),
      cpf: input.cpf.replace(/\D/g, ""),
    };
    const requiresCpf = paymentRequiresCpf(pendingPayment?.method, get().merchantPaymentConfig.paymentMethods?.providers);
    if (!buyer.name || !buyer.email || buyer.phone.length < 10 || (requiresCpf || buyer.cpf) && buyer.cpf.length !== 11) {
      return { ok: false, error: requiresCpf ? "Preencha nome, e-mail, telefone e CPF válidos." : "Confira nome, e-mail e telefone para continuar." };
    }

    try {
      await api.updateCustomer({
        customer: {
          fullName: buyer.name,
          email: buyer.email,
          phone: buyer.phone,
          ...(buyer.cpf ? { cpf: buyer.cpf } : {}),
        },
      });
      set((state) => ({
        buyer: { ...state.buyer, ...buyer, cpf: buyer.cpf || state.buyer.cpf },
        leadRegistered: true,
        pendingPayment: null,
      }));

      if (pendingPayment) {
        await get().pay(pendingPayment.method, pendingPayment.installments);
      }
      return { ok: true };
    } catch {
      return { ok: false, error: "Não foi possível salvar seus dados agora. Tente novamente." };
    }
  },

  confirmUpdatedOrder: async (fingerprint) => {
    const pending = get().pendingPriceReview;
    if (!pending || get().paymentSubmitting || get().paymentCreating || pending.review.confirmation_fingerprint !== fingerprint) return;
    if (pending.chain) await get().selectCryptoChain(pending.chain, fingerprint);
    else await get().pay(pending.method, pending.installments, fingerprint);
  },

  pay: async (method, installments, confirmedCartFingerprint) => {
    const { api, cart, leadRegistered } = get();
    if (!api || get().status === "completed" || get().paymentIntent || get().paymentSubmitting || get().paymentCreating || get().cartUpdating || get().crossSellRecoveryRequired || api.requiresCrossSellReconciliation || get().chatRecovery || api.requiresChatRecovery || api.chatState?.payment_intent_id) return;
    if (get().pendingPriceReview && confirmedCartFingerprint !== get().pendingPriceReview!.review.confirmation_fingerprint) return;

    const availableMethods = paymentChoicesForConfig(get().merchantPaymentConfig);
    if (!availableMethods.some((available) => available.key === method)) {
      const errorMsg: Message = {
        id: `error_${Date.now()}`,
        role: "agent",
        text: "Essa forma de pagamento não está disponível para esta loja.",
        timestamp: Date.now(),
      };
      set((s) => ({ messages: [...s.messages, errorMsg] }));
      return;
    }

    set({ selectedPaymentMethod: method });
    const shippingChosen = Boolean(cart.shipping) ||
      cart.status === "shipping_calculated" || cart.status === "ready_to_pay";
    if (!shippingChosen) {
      const errorMsg: Message = {
        id: `error_${Date.now()}`,
        role: "agent",
        text: "Selecione um frete antes de pagar.",
        quickReplies: ["Alterar frete"],
        timestamp: Date.now(),
      };
      set((s) => ({ messages: [...s.messages, errorMsg] }));
      return;
    }

    const needsDocument = paymentRequiresCpf(method, get().merchantPaymentConfig.paymentMethods?.providers)
      && get().buyer.cpf?.replace(/\D/g, "").length !== 11;
    if (get().fiscalActive && (!leadRegistered || get().collectionStage === "data_collection" || get().fiscalFields?.length)) {
      await get().requestCustomerCollection({ method, installments, confirmedCartFingerprint });
      return;
    }
    if (!leadRegistered || (!get().fiscalActive && needsDocument)) {
      set((state) => ({
        pendingPayment: { method, installments },
        messages: [...state.messages, {
          id: `agent_lead_${Date.now()}`,
          role: "agent",
          text: "Antes de gerar o pagamento, preciso registrar seus dados para acompanhar seu pedido.",
          blocks: [{ type: "lead_capture" }],
          timestamp: Date.now(),
        }],
      }));
      return;
    }

    if (method === "crypto") {
      const chainSelectMsg: Message = {
        id: `agent_pay_${Date.now()}`,
        role: "agent",
        text: "Escolha a rede para pagar com USDC:",
        blocks: [{ type: "crypto_chain_select", data: { chains: ["polygon", "base"] } }],
        timestamp: Date.now(),
      };
      set((s) => ({ messages: [...s.messages, chainSelectMsg] }));
      return;
    }

    set(state => ({ paymentSubmitting: true, paymentCreating: true, messages: retireCheckoutControls(state.messages) }));
    try {
      const intent = await api.createPaymentIntent(method, installments, { confirmedCartFingerprint });
      if (get().api !== api) return;
      if (method === "pix" && !intent.pix_code?.trim()) {
        throw new Error("pix_payload_unavailable");
      }
      void trackEvent("payment_method_selected", { method, intent_id: intent.intent_id });
      set({
        paymentIntent: intent,
        pendingPriceReview: null,
        cart: { ...get().cart, ...(intent.experience ? cartFromExperience(intent.experience) : {}), totalToPay: intent.amount_cents! / 100, status: "ready_to_pay" },
        ...(intent.experience ? { activeDiscount: activeDiscountFromNudge(intent.experience.commercial_nudge) } : {}),
      });

      const isCard = method === "credito" || method === "debito";
      if (isCard && (!intent.stripe_client_secret || !intent.stripe_publishable_key) && !intent.invoice_url) {
        throw new Error("card_checkout_unavailable");
      }
      if (method === "boleto" && !intent.invoice_url) {
        throw new Error("boleto_invoice_unavailable");
      }
      const blockType = method === "pix"
        ? "pix_payment"
        : method === "boleto"
          ? "boleto_payment"
          : intent.invoice_url
            ? "hosted_card_payment"
            : "stripe_card";
      const blockText = method === "pix"
        ? "Pix"
        : method === "boleto"
          ? "Boleto gerado! Abra o link seguro para pagar."
          : intent.invoice_url
            ? "Abra o ambiente seguro para informar o cartão e concluir o pagamento."
            : cardLabels(get().agent.language).title;
      const paymentMsg: Message = {
        id: `agent_pay_${Date.now()}`,
        role: "agent",
        text: blockText,
        blocks: [{
          type: blockType,
          data: {
            intent_id: intent.intent_id,
            pix_code: intent.pix_code,
            pix_qr_url: intent.pix_qr_url,
            invoice_url: intent.invoice_url,
            hosted_card: Boolean(isCard && intent.invoice_url),
            stripe_client_secret: intent.stripe_client_secret,
            stripe_publishable_key: intent.stripe_publishable_key,
            stripe_account_id: intent.stripe_account_id,
            expires_at_unix: intent.expires_at_unix,
            amount_cents: intent.amount_cents,
          },
        }],
        timestamp: Date.now(),
      };
      set((s) => ({ messages: [...s.messages, paymentMsg] }));
    } catch (error) {
      if (get().api !== api) return;
      const review = priceReviewPatch(error, get(), { method, installments });
      if (review) { set(review); return; }
      if (error instanceof CheckoutApiError && error.code === "fiscal_customer_data_required") {
        set({ pendingPayment: { method, installments, confirmedCartFingerprint, sessionId: get().sessionId!, context: collectionPaymentContext(get()) } });
        if (get().collectFiscalRecipient(error)) return;
      }
      if (isMerchantSalesSuspendedError(error)) {
        set({ status: "error", error: MERCHANT_SALES_SUSPENDED_MESSAGE });
        return;
      }
      const errorMsg: Message = {
        id: `error_${Date.now()}`,
        role: "agent",
        text: checkoutPaymentErrorMessage(error),
        quickReplies: ["Tentar novamente"],
        paymentRetry: { method, installments },
        timestamp: Date.now(),
      };
      set((s) => ({ messages: [...s.messages, errorMsg] }));
    } finally {
      if (get().api === api) set({ paymentSubmitting: false, paymentCreating: false });
    }
  },

  selectCryptoChain: async (chain, confirmedCartFingerprint) => {
    const { api, leadRegistered } = get();
    if (!api || get().paymentIntent || get().paymentSubmitting || get().paymentCreating || get().cartUpdating || get().crossSellRecoveryRequired || api.requiresCrossSellReconciliation || get().chatRecovery || api.requiresChatRecovery || api.chatState?.payment_intent_id) return;
    if (get().pendingPriceReview && confirmedCartFingerprint !== get().pendingPriceReview!.review.confirmation_fingerprint) return;
    if (get().fiscalActive && (get().collectionStage === "data_collection" || get().fiscalFields?.length)) {
      await get().requestCustomerCollection({ method: "crypto", chain, confirmedCartFingerprint });
      return;
    }

    if (!leadRegistered) {
      await get().pay("crypto");
      return;
    }

    set({ paymentSubmitting: true, paymentCreating: true });
    try {
      const intent = await api.createPaymentIntent("crypto", undefined, { chain, confirmedCartFingerprint });
      if (get().api !== api) return;
      void trackEvent("payment_method_selected", { method: "crypto", intent_id: intent.intent_id, chain });
      set({
        paymentIntent: intent,
        pendingPriceReview: null,
        cart: { ...get().cart, ...(intent.experience ? cartFromExperience(intent.experience) : {}), totalToPay: intent.amount_cents! / 100, status: "ready_to_pay" },
        ...(intent.experience ? { activeDiscount: activeDiscountFromNudge(intent.experience.commercial_nudge) } : {}),
      });

      const paymentMsg: Message = {
        id: `agent_pay_${Date.now()}`,
        role: "agent",
        text: "Envie o valor em USDC para o endereço abaixo.",
        blocks: [{
          type: "crypto_payment",
          data: {
            intent_id: intent.intent_id,
            crypto_chain_label: intent.crypto_chain_label,
            crypto_network: intent.crypto_network,
            crypto_token_symbol: intent.crypto_token_symbol,
            crypto_amount_display: intent.crypto_amount_display,
            crypto_amount_atomic: intent.crypto_amount_atomic,
            crypto_destination_address: intent.crypto_destination_address,
            crypto_token_address: intent.crypto_token_address,
            crypto_chain_id: intent.crypto_chain_id,
            crypto_rpc_url: intent.crypto_rpc_url,
            crypto_block_explorer_url: intent.crypto_block_explorer_url,
            crypto_native_currency: intent.crypto_native_currency,
            crypto_transfers: intent.crypto_transfers,
            expires_at_unix: intent.expires_at_unix,
            amount_cents: intent.amount_cents,
          },
        }],
        timestamp: Date.now(),
      };
      set((s) => ({ messages: [...s.messages, paymentMsg] }));
    } catch (error) {
      if (get().api !== api) return;
      const review = priceReviewPatch(error, get(), { method: "crypto", chain });
      if (review) { set(review); return; }
      if (error instanceof CheckoutApiError && error.code === "fiscal_customer_data_required") {
        set({ pendingPayment: { method: "crypto", chain, confirmedCartFingerprint, sessionId: get().sessionId!, context: collectionPaymentContext(get()) } });
        if (get().collectFiscalRecipient(error)) return;
      }
      if (isMerchantSalesSuspendedError(error)) {
        set({ status: "error", error: MERCHANT_SALES_SUSPENDED_MESSAGE });
        return;
      }
      const errorMsg: Message = {
        id: `error_${Date.now()}`,
        role: "agent",
        text: checkoutPaymentErrorMessage(error),
        quickReplies: ["Tentar novamente"],
        timestamp: Date.now(),
      };
      set((s) => ({ messages: [...s.messages, errorMsg] }));
    } finally {
      if (get().api === api) set({ paymentSubmitting: false, paymentCreating: false });
    }
  },

  checkPayment: async () => {
    const { api, paymentIntent: intent, paymentCheck, status } = get();
    if (!api || !intent?.intent_id || status !== "active" || paymentCheck || get().cartUpdating) return;
    const check = {};
    const stillCurrent = () => get().paymentCheck === check && get().api === api &&
      get().paymentIntent?.intent_id === intent.intent_id && get().status === "active" && !get().cartUpdating;
    set({ paymentCheck: check });
    try {
      const result = await api.getPaymentStatus(intent.intent_id);
      if (!stillCurrent()) return;
      if (intent.method === "pix" && ((result.method !== undefined && result.method !== "pix") ||
          (result.amount_cents !== undefined && intent.amount_cents !== undefined && result.amount_cents !== intent.amount_cents))) {
        throw new Error("payment_status_mismatch");
      }
      const outcome = paymentPollingOutcome(result.status);
      if (outcome === "completed" && result.checkout_status !== "pending") {
        get().stopPolling();
        void trackEvent("order_completed", { intent_id: intent.intent_id });
        set({ cart: { ...get().cart, status: "paid" }, status: "completed" });
      } else if (intent.method === "pix") {
        const terminal = outcome === "failed";
        const recovery = (result.status === "failed" || result.status === "cancelled") &&
          ["expired", "cancelled", "rejected"].includes(result.pix_recovery ?? "") ? result.pix_recovery : undefined;
        const waiting = result.status === "pending" || result.status === "requires_action";
        const expires = result.expires_at_unix;
        if (terminal) get().stopPolling();
        set({ paymentIntent: { ...get().paymentIntent!, status: result.status, pix_recovery: recovery,
          expires_at_unix: expires && Number.isSafeInteger(expires) ? expires : intent.expires_at_unix,
          verification: recovery ? undefined : !waiting ? "unavailable" : get().paymentPolling ? undefined : "paused",
        } });
      } else if (outcome === "failed") {
        get().stopPolling();
        set({ status: "error", error: "payment_failed" });
      }
    } catch {
      if (stillCurrent() && intent.method === "pix") {
        set({ paymentIntent: { ...get().paymentIntent!, verification: "unavailable" } });
      }
    } finally {
      if (get().paymentCheck === check) set({ paymentCheck: null });
    }
  },

  pollPayment: () => {
    const { api, paymentIntent } = get();
    if (!api || !paymentIntent?.intent_id || get().paymentPolling || get().status === "completed") return;
    set({ paymentPolling: true });
    startPolling();
    const current = () => get().api === api && get().paymentIntent?.intent_id === paymentIntent.intent_id &&
      get().paymentPolling && get().status === "active" && !get().cartUpdating;
    // A websocket event is a prompt to read the same scoped intent, not authority to retry.
    const refresh = () => { if (current()) void get().checkPayment(); };
    wsCleanup = connectPaymentWs({
      apiBaseUrl: api.apiBaseUrl,
      token: api.authToken,
      intentId: paymentIntent.intent_id,
      onApproved: refresh,
      onFailed: refresh,
      onError: () => { if (current()) startPolling(); },
    });
  },

  stopPolling: () => {
    if (wsCleanup) {
      wsCleanup();
      wsCleanup = null;
    }
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    set({ paymentPolling: false, paymentCheck: null });
  },

  setActiveDiscount: (stage, percent, couponCode?, message?) => {
    set((s) => ({
      activeDiscount: { stage, percent, couponCode, message },
      cart: percent > 0
        ? { ...s.cart, totalToPay: undefined, discount: Math.round((s.cart.total * (percent / 100)) * 100) / 100 }
        : s.cart,
    }));
  },

  dismissDiscount: () => {
    // Closing the presentation must never discard a benefit already authorized
    // and persisted by the API; it only hides the local notice.
    set({ activeDiscount: null });
  },

  changePaymentMethod: async (method) => {
    const current = get();
    if (current.status === "completed" || current.isTyping || current.paymentSubmitting || current.paymentCreating
      || current.cartUpdating || current.chatRecovery || current.api?.requiresChatRecovery
      || (current.paymentIntent && ["approved", "refunded"].includes(current.paymentIntent.status))) return;
    if (pixNeedsVerification(current.paymentIntent)) {
      await current.checkPayment();
      return;
    }
    const available = paymentChoicesForConfig(current.merchantPaymentConfig);
    const selected = available.find((payment) => payment.key === method);
    if (!selected) {
      set((state) => ({ messages: [...state.messages, {
        id: `payment_unavailable_${Date.now()}`,
        role: "agent",
        text: "Essa forma de pagamento não está disponível para esta loja.",
        timestamp: Date.now(),
      }] }));
      return;
    }

    if (current.paymentIntent?.status === "requires_action" || current.paymentIntent?.status === "pending") {
      if (current.paymentIntent.method === method || (current.paymentIntent.method === "card" && method === "credito")) return;
    }
    const previous = current.paymentIntent;
    if (previous?.method === "pix" && method === "pix" && !previous.pix_recovery) return;
    set({ selectedPaymentMethod: method });
    // No prior intent exists yet: this is a normal first selection.
    if (!current.paymentIntent) {
      await get().pay(method);
      return;
    }
    if (!current.api || current.paymentSubmitting || current.paymentCreating || current.cartUpdating || current.chatRecovery) return;

    const buyerChoice: Message = {
      id: `user_payment_change_${Date.now()}`,
      role: "user",
      text: selected.label,
      timestamp: Date.now(),
    };
    set((state) => ({ messages: [...state.messages, buyerChoice], isTyping: true }));
    try {
      // `reopenCheckout` is the server-authoritative cancellation barrier. A
      // new Pix/card intent is never started until it has confirmed that the
      // old intent is no longer payable.
      const retryId = previous?.pix_recovery ? previous.intent_id : undefined;
      const experience = await current.api.reopenCheckout("payment", retryId);
      if (get().api !== current.api || get().status === "completed") return;
      get().stopPolling();
      set((state) => ({
        paymentIntent: null,
        pendingPriceReview: null,
        pendingPayment: null,
        activeDiscount: null,
        isTyping: false,
        cart: { ...cartFromExperience(experience), status: cartStatusFromExperience(experience) },
        messages: retireCheckoutControls(state.messages),
      }));
      if (get().cart.status === "awaiting") {
        // A real invalidated physical quote still needs server-guided delivery,
        // not a payment attempt followed by a dead-end "Voltar" error.
        await get().sendMessage("Vamos prosseguir");
        return;
      }
      await get().pay(method);
    } catch {
      if (get().api !== current.api) return;
      set((state) => ({
        isTyping: false,
        selectedPaymentMethod: current.selectedPaymentMethod,
        messages: [...state.messages, {
          id: `payment_change_error_${Date.now()}`,
          role: "agent",
          text: previous?.method === "pix" ? pixLabels(current.agent.language).retryBlocked
            : "Ainda não foi possível trocar a forma de pagamento. Aguarde a confirmação do cancelamento do pagamento anterior e tente novamente.",
          timestamp: Date.now(),
        }],
      }));
    }
  },

  applyCouponCode: async (code) => {
    const { api, cart } = get();
    if (!api) return { ok: false, error: "Sessão não iniciada" };
    if (get().crossSellRecoveryRequired || api.requiresCrossSellReconciliation) return { ok: false, error: get().cartError ?? CROSS_SELL_UNCERTAIN_MESSAGE };
    try {
      const result = await api.applyCoupon(code.trim().toUpperCase(), {
        items: cart.items.map((it) => ({ sku: it.sku, name: it.name, price: it.price, quantity: it.quantity })),
        total: cart.total,
      });
      const nextCart = result.experience
        ? cartFromExperience(result.experience)
        : { ...cart, totalToPay: undefined, discount: result.discount_applied ?? 0 };
      const nudge = result.experience?.commercial_nudge;
      set({
        cart: { ...nextCart, status: get().cart.status },
        pendingPriceReview: null,
        activeDiscount: activeDiscountFromNudge(nudge),
      });
      return { ok: true };
    } catch (err: any) {
      return { ok: false, error: err?.message || "Cupom inválido ou expirado" };
    }
  },

  proceedToPayment: (methods) => {
    const s = get();
    // A detached coupon component/effect must not replace an in-flight or
    // already-created payment with a second chooser.
    if (s.status === "completed" || s.paymentIntent || s.paymentCreating || s.paymentSubmitting || s.cartUpdating
      || s.chatRecovery || s.api?.requiresChatRecovery) return;
    const permitted = paymentChoicesForConfig(s.merchantPaymentConfig);
    const permittedKeys = new Set(permitted.map((method) => method.key));
    const requested = methods?.filter((method) => permittedKeys.has(method.key)) ?? [];
    const list = [...requested, ...permitted.filter((method) => !requested.some((choice) => choice.key === method.key))];
    set((st) => ({
      messages: [...retireCheckoutControls(st.messages), {
        id: `agent_pay_${Date.now()}`,
        role: "agent",
        text: "Como você quer pagar?",
        blocks: [{ type: "payment_methods", data: { methods: list } }],
        checkoutStage: "payment",
        timestamp: Date.now(),
      }],
      cart: { ...st.cart, status: "ready_to_pay" },
    }));
  },

  /**
   * Progressive discount: map checkout cart status → discount stage → percent.
   * Fires the DiscountBanner with increasing percent as the buyer advances.
   * Only activates when merchant has progressiveDiscount.enabled.
   */
  applyProgressiveDiscount: async (cartStatus) => {
    if (get().crossSellRecoveryRequired || get().api?.requiresCrossSellReconciliation) return;
    const { progressiveDiscount } = get();
    if (!progressiveDiscount?.enabled) return;

    const eventMap: Record<string, string> = {
      awaiting: "coupon_field_clicked",
      shipping_calculated: "checkout_abandoned",
      ready_to_pay: "payment_method_selected",
    };
    const stageMap: Record<string, DiscountStage> = {
      awaiting: "initial_coupon",
      shipping_calculated: "abandoned_cart",
      ready_to_pay: "payment_nudge",
    };
    const event = eventMap[cartStatus];
    const stage = stageMap[cartStatus];
    if (!event || !stage) return;

    const result = await trackEvent(event as never);
    if (get().crossSellRecoveryRequired || get().api?.requiresCrossSellReconciliation) return;
    const approved = result?.progressive_offer?.approved_percent ?? 0;
    if (approved <= 0) return;
    const message = `Desconto progressivo aprovado: ${approved}% foi aplicado a este checkout.`;
    get().setActiveDiscount(stage, approved, undefined, message);
  },

  evaluateAdvancedRules: () => {
    const { advancedRules, cart, buyer } = get();
    if (!advancedRules.length) return;
    const context = {
      cart: { items: cart.items, total: cart.total },
      buyer: { isReturning: buyer.isReturning, purchaseCount: buyer.purchaseCount },
      session: { stage: "active" },
    };
    const actions = evaluateRules(advancedRules, context);
    set({ activeRuleActions: actions });
  },

  resetSession: () => {
    if (wsCleanup) { wsCleanup(); wsCleanup = null; }
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
    set({
      status: "loading",
      fiscalRecipient: {}, fiscalFields: null, fiscalActive: false, fiscalMode: "buyer", fiscalUpdating: false,
      collectionStage: null, collectionRequested: false,
      api: null,
      sessionId: null,
      chatRecovery: null,
      chatResponseUnavailable: false,
      isTyping: false,
      cart: { items: [], total: 0, serviceFee: 0, discount: 0, status: "awaiting" },
      messages: [],
      paymentIntent: null,
      selectedPaymentMethod: null,
      pendingPriceReview: null,
      paymentSubmitting: false,
      paymentPolling: false,
      paymentCheck: null,
      paymentCreating: false,
      cartUpdating: false,
      cartError: null,
      staleCrossSellQuotes: {},
      preparedCrossSellQuotes: {}, crossSellQuoteGeneration: {}, crossSellRecoveryRequired: false,
      activeDiscount: null,
      oneBuyClickPreferences: null,
      leadRegistered: false,
      pendingPayment: null,
      error: null,
    });
  },
}));
