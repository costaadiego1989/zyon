export const PAYMENT_PROVIDER_PORT = Symbol("PAYMENT_PROVIDER_PORT");

/** How the merchant share is settled for this immutable payment intent. */
export type MerchantSettlementMode = "immediate_split" | "delayed_merchant_payout";

export type CreateProviderPaymentInput = {
  provider?: "asaas" | "stripe" | "mercadopago" | "crypto";
  providerAccountFingerprint?: string;
  merchantId: string;
  sessionId: string;
  intentId: string;
  /**
   * Stable idempotency key derived from `(merchantId, sessionId, idempotencyKey)`.
   * Unlike `intentId` (random per attempt), this aligns the provider's own
   * dedupe with the local idempotency tuple so a client retry after a partial
   * failure reuses the same provider charge instead of creating a second
   * (ADR 0001 #6).
   */
  providerIdempotencyKey?: string;
  amountCents: number;
  currency: string;
  method: string;
  description?: string;
  /** Provider-validated contact for PIX or boleto notifications. */
  payerEmail?: string;
  /** Buyer details already collected and validated by the checkout. */
  payerName?: string;
  payerIdentification?: { type: "CPF" | "CNPJ"; number: string };
  // Asaas-only (pix / boleto / card via Asaas)
  asaasCustomerId?: string;
  creditCard?: {
    holderName: string;
    number: string;
    expiryMonth: string;
    expiryYear: string;
    ccv: string;
  };
  creditCardHolderInfo?: {
    name: string;
    email: string;
    cpfCnpj: string;
    postalCode: string;
    addressNumber: string;
    phone: string;
  };
  remoteIp?: string;
  stripeConnectAccountId?: string;
  /** Accounts v2 Managed Risk direct charges belong to the connected account. */
  stripeChargeMode?: "direct_v2";
  platformFeeCents?: number;
  /** Authenticated collector comparison, frozen before creating the payment. */
  mercadoPagoFeeMode?: "split" | "same_account";
  /**
   * `delayed_merchant_payout` is opt-in. Its charge must be created on the
   * platform account, and a merchant destination is snapshotted for the
   * provider-transfer worker after the buyer return window closes.
   */
  settlementMode?: MerchantSettlementMode;
  merchantPayoutDestination?: string;
  merchantPayoutHoldDays?: number;
  merchantPayoutAnchor?: "fulfillment";
  /**
   * Crypto-only: buyer-selected chain override. When set (and valid for the
   * merchant's crypto config), the crypto quote is built on this chain instead
   * of the merchant's configured default chain.
   */
  preferredChain?: "polygon" | "base";
  /**
   * Crypto-only: live BRL/USDC rate to use when computing the USDC amount,
   * overriding the merchant's configured brlPerUsdc. Falls back to the merchant
   * value when absent.
   */
  brlPerUsdcOverride?: number;

marketplacePublicAdmission?: { version: 1; profile: import("../../application/marketplace-public-payment-admission.service.js").MarketplacePublicPaymentProfile };
marketplaceFunding?: import("../../../marketplace/domain/services/marketplace-funding-budget.js").FrozenMarketplaceFunding;
};

export type CryptoTransferQuotePayload = {
  kind: "merchant" | "platform_fee";
  destinationAddress: string;
  amountAtomic: string;
  amountDisplay: string;
};

export type CryptoBuyerFacingPayload = {
  chainId: number;
  chain: "polygon" | "base";
  evmNetwork: "mainnet" | "testnet";
  chainLabel: string;
  tokenAddress: string;
  tokenSymbol: "USDC";
  amountAtomic: string;
  amountDisplay: string;
  destinationAddress: string;
  transfers?: CryptoTransferQuotePayload[];
  quoteExpiresAt: string;
  walletConnectProjectId?: string;
};

export type CreateProviderPaymentOutput = {
  providerPaymentId: string;
  status: "pending" | "requires_action";
  buyerFacingPayload: {
    qrCodeCopyPaste?: string;
    invoiceUrl?: string;
    encodedQrImage?: string;
    clientSecret?: string;
    stripePublishableKey?: string;
    stripeAccountId?: string;
  } & Partial<CryptoBuyerFacingPayload>;
};

export type AuthoritativePaymentState =
  | "approved"
  | "failed"
  | "pending"
  | "unknown"
  | "chargeback_pending"
  | "chargeback_won"
  | "chargeback_lost";

export type FetchPaymentStatusInput = {
  provider?: CreateProviderPaymentInput["provider"];
  providerAccountFingerprint?: string;
  settlementMode?: MerchantSettlementMode;
  merchantId: string;
  providerPaymentId: string;
  stripeConnectAccountId?: string;
  stripeChargeMode?: "direct_v2";

marketplaceAccount?: MarketplaceCaptureAccount;
marketplacePayment?: {
    intentId: string;
    sessionId: string;
    amountCents: number;
    currency: string;
    method: string;
    asaasCustomerId?: string;
  };
};

/** Private GET-only original operation receipt; never part of buyerFacing output. */
export type ReadPaymentReceiptInput = FetchPaymentStatusInput & { original: CreateProviderPaymentInput };
export type AuthoritativePaymentReceipt = { provider: "stripe" | "asaas" | "mercadopago"; accountFingerprint: string; environment: "test" | "live";
  operationId: string; amountCents: number; currency: string; captured: boolean; instrument: "credit" | "debit" | "dynamic_pix" | "static_pix" | "boleto";
  paidAt: string; authorizationCode?: string; authorizationKind?: "card_authorization" | "pix_end_to_end"; nsu?: string; brand?: string; evidenceReference: string };

export type FetchPaymentStatusOutput = {
  state: AuthoritativePaymentState;
  /** Normalized by the provider adapter, never copied from a client or callback body. */
  failureReason?: "provider_expired" | "provider_cancelled" | "provider_rejected";
  approvedAmountCents?: number;
  /** Currency observed on the provider payment, never copied from the local intent. */
  currency?: string;
  /** Provider external reference, used to bind a signed hosted-checkout event. */
  externalReference?: string;
};

export type RefundPaymentInput = {
  /**
   * Frozen routing identity from the payment creation. A refund is a financial
   * mutation and must use the account that captured the original charge.
   */
  provider?: CreateProviderPaymentInput["provider"];
  providerAccountFingerprint?: string;
  settlementMode?: MerchantSettlementMode;
  merchantId: string;
  providerPaymentId: string;
  stripeConnectAccountId?: string;
  stripeChargeMode?: "direct_v2";
  amountCents: number;
  reason?: string;
  /** Stable key for retrying the same return without issuing it twice. */
  idempotencyKey?: string;

marketplaceAccount?: MarketplaceCaptureAccount;
};

export type RefundPaymentOutput = {
  refundId: string;
  status: "succeeded" | "pending" | "failed" | "manual_required";
};

/** Authoritative state of an already-created provider refund. */
export type RefundProviderState = "succeeded" | "pending" | "failed" | "unknown";

export type FetchRefundStatusInput = {
  provider?: CreateProviderPaymentInput["provider"];
  providerAccountFingerprint?: string;
  settlementMode?: MerchantSettlementMode;
  merchantId: string;
  providerPaymentId: string;
  stripeConnectAccountId?: string;
  stripeChargeMode?: "direct_v2";
  providerRefundId: string;
  /** Amount reserved before submission; binds recovery to this exact attempt. */
  amountCents?: number;
  currency?: string;
  /**
   * Stable merchant reference for providers whose refund list lacks a
   * provider-generated refund id. It is never used to issue a new refund.
   */
  refundReference?: string;

marketplaceAccount?: MarketplaceCaptureAccount;
};

export type FetchRefundStatusOutput = {
  state: RefundProviderState;
  providerRefundId?: string;
};

export interface PaymentProviderPort {
  enrichCryptoReceipt?(receipt: import("./crypto-verifier.port.js").PrivateCryptoReceipt): Promise<import("./crypto-verifier.port.js").PrivateCryptoReceipt>;
  readPaymentReceipt?(input: ReadPaymentReceiptInput): Promise<AuthoritativePaymentReceipt>;

  /** Known original standard-checkout charge only; no cross-provider fallback. */
  readCancellationStatus?(input: import("../pending-payment-cancellation.js").PendingPaymentCancellationInput): Promise<import("../pending-payment-cancellation.js").PendingPaymentCancellationResult>;
  /** Must re-read eligibility and never refund or cancel a captured charge. */
  cancelPendingPayment?(input: import("../pending-payment-cancellation.js").PendingPaymentCancellationInput): Promise<import("../pending-payment-cancellation.js").PendingPaymentCancellationResult>;

  /** Only confirms an unpaid charge is no longer payable. Unknown stays blocked. */
  cancelPayment?(input: FetchPaymentStatusInput): Promise<{ state: "cancelled" | "blocked" | "unknown" }>;
  creationAccountFingerprint?(): string;
  /** Freeze the route/account before reserving a new financial operation. */
  preparePayment?(input: CreateProviderPaymentInput): Promise<CreateProviderPaymentInput>;
  /** Empty search results never prove that a timed-out POST had no effect. */
  recoverPayment?(input: CreateProviderPaymentInput, firstAttemptAt: string): Promise<CreateProviderPaymentOutput | null>;
  createPayment(input: CreateProviderPaymentInput): Promise<CreateProviderPaymentOutput>;
  createCustomer?(input: {
    marketplaceAccount?: MarketplaceCaptureAccount;
    merchantId: string;
    name: string;
    email: string;
    cpfCnpj: string;
    phone?: string;
    settlementMode?: MerchantSettlementMode;
  }): Promise<string>;
  /**
   * Authoritative provider state for reconciliation of stale intents. Never used
   * for optimistic confirmation — only to drive the same transitions a webhook would.
   */
  fetchPaymentStatus?(input: FetchPaymentStatusInput): Promise<FetchPaymentStatusOutput>;
  /**
   * Refund a previously approved payment. Returns refund ID and status.
   * Crypto payments return status: "manual_required" (no automated refund).
   */
  refundPayment?(input: RefundPaymentInput): Promise<RefundPaymentOutput>;
  /**
   * Reads an already-created refund without issuing another financial POST.
   * Unavailable or inconclusive adapters return `unknown` so callers retain
   * their durable PENDING marker for manual reconciliation.
   */
  fetchRefundStatus?(input: FetchRefundStatusInput): Promise<FetchRefundStatusOutput>;
  /** GET-only proof before a human-confirmed, bounded idempotent recovery. */
  readRefundRecoveryEligibility?(input: RefundPaymentInput): Promise<boolean>;

prepareMarketplaceAccount?(input: Pick<MarketplaceCaptureAccount, "provider" | "environment">): Promise<MarketplaceCaptureAccount>;
readMarketplacePaymentAction?(input: FetchPaymentStatusInput): Promise<ReadMarketplacePaymentActionOutput>;
}

export type MarketplaceCaptureAccount = {
  provider: "stripe" | "asaas";
  environment: "test" | "live";
  accountFingerprint: string;
};

export type ReadMarketplacePaymentActionOutput = {
  providerStatus: import("../marketplace-payment-resume.js").MarketplacePaymentProviderStatus;
  action: null | {
    kind: "stripe_card_entry" | "stripe_card_3ds";
    clientSecret: string;
    publishableKey: string;
  } | { kind: "asaas_pix"; copyPaste: string; encodedImage?: string; expiresAt: string }
    | { kind: "asaas_boleto"; invoiceUrl: string };
  reason: import("../marketplace-payment-resume.js").MarketplacePaymentActionReason | null;
};
