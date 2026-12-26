import { startWhatsAppPaymentRequest } from "../../../shared/whatsapp/whatsapp-automation-context.js";
import { assertStandardCancellationInput, exactCancellationAmount, type PendingPaymentCancellationInput, type PendingPaymentCancellationResult } from "../domain/pending-payment-cancellation.js";
import type { ReadPaymentReceiptInput, AuthoritativePaymentReceipt } from "../domain/ports/payment-provider.port.js";
import { Injectable } from "@nestjs/common";
import { createHash } from "node:crypto";
import { PaymentCreationRejectedError } from "../domain/payment-creation-rejected.error.js";
import type {
  CreateProviderPaymentInput,
  CreateProviderPaymentOutput,
  FetchPaymentStatusInput,
  FetchPaymentStatusOutput,
  PaymentProviderPort
} from "../domain/ports/payment-provider.port.js";

function mercadoPagoStateFromStatus(
  status: string | undefined,
  statusDetail: string | undefined,
): FetchPaymentStatusOutput["state"] {
  switch (status) {
    case "approved":
      return "approved";
    case "rejected":
    case "cancelled":
    case "refunded":
      return "failed";
    case "pending":
    case "in_process":
    case "in_mediation":
      return "pending";
    case "charged_back":
      // Mercado Pago keeps the chargeback result in `status_detail`: the
      // amount is still being reviewed, was returned to the buyer, or was
      // reinstated to the seller.
      if (statusDetail === "settled") return "chargeback_lost";
      if (statusDetail === "reimbursed") return "chargeback_won";
      return "chargeback_pending";
    default:
      return "unknown";
  }
}

type MercadoPagoPaymentMethod = "pix" | "boleto" | "card";

type MercadoPagoPayment = {
  id?: number | string;
  status?: string;
  external_reference?: string;
  payment_method_id?: string;
  metadata?: { intent_id?: string; session_id?: string };
  transaction_amount?: number;
  currency_id?: string;
  date_of_expiration?: string;
  point_of_interaction?: { transaction_data?: { qr_code?: string; qr_code_base64?: string; ticket_url?: string } };
  transaction_details?: { external_resource_url?: string };
};

function paymentMethodFromMethod(method: string): MercadoPagoPaymentMethod {
  switch (method.toLowerCase()) {
    case "pix":
      return "pix";
    case "boleto":
      return "boleto";
    case "card":
      return "card";
    default:
      throw new Error(`mercadopago_unsupported_method:${method}`);
  }
}

function majorUnitsFromCents(amountCents: number): number {
  return Number((amountCents / 100).toFixed(2));
}

/** Provider-observed approval only. Preserve decimal meaning before converting
 * to exact cents; never round a fractional cent or use a local expected value.
 * The bounded grammar deliberately excludes Number()/parseFloat() coercions. */
function observedMercadoPagoApprovalCents(value: unknown): number | undefined {
  let decimal: string;
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value <= 0) return undefined;
    decimal = String(value);
  } else if (typeof value === "string") decimal = value;
  else return undefined;
  if (!decimal.length || decimal.length > 32) return undefined;
  const parts = /^(\d+)(?:\.(\d+))?$/.exec(decimal);
  if (!parts) return undefined;
  const fraction = parts[2] ?? "";
  if (/[1-9]/.test(fraction.slice(2))) return undefined;
  const cents = BigInt(parts[1]!) * 100n + BigInt((fraction + "00").slice(0, 2));
  if (cents <= 0n || cents > BigInt(Number.MAX_SAFE_INTEGER)) return undefined;
  return Number(cents);
}

function notificationUrlFor(input: CreateProviderPaymentInput): string | undefined {
  const base = process.env.API_PUBLIC_URL?.trim().replace(/\/+$/, "");
  if (!base) return undefined;
  // Mercado Pago signs every delivery. The reference is only a lookup key after
  // that signature check and lets Checkout Pro map its later payment id back to
  // the intent created before the buyer reaches the hosted page.
  return `${base}/webhooks/mercadopago?intent_ref=${encodeURIComponent(input.intentId)}`;
}

function payerFor(input: CreateProviderPaymentInput): Record<string, unknown> {
  const [firstName, ...lastNames] = (input.payerName?.trim() ?? "").split(/\s+/);
  return {
    email: input.payerEmail,
    ...(firstName ? { first_name: firstName } : {}),
    ...(lastNames.length ? { last_name: lastNames.join(" ") } : {}),
    ...(input.payerIdentification ? { identification: input.payerIdentification } : {}),
  };
}

@Injectable()
export class MercadoPagoPaymentAdapter implements PaymentProviderPort {
  private accountIdPromise?: Promise<string | undefined>;
  constructor(
    private readonly apiBaseUrl: string,
    private readonly accessToken: string,
    private readonly publicKey: string | undefined,
    private readonly fetchImpl: typeof fetch,
    private readonly marketplaceSeller = false,
    private readonly requirePlatformSplit = false,
    private readonly platformAccount?: MercadoPagoPaymentAdapter,
  ) {}

  validatePlatformFee(input: CreateProviderPaymentInput): void {
    if (this.requirePlatformSplit && !this.marketplaceSeller && (input.platformFeeCents ?? 0) > 0) {
      throw new PaymentCreationRejectedError("mercadopago_oauth_required_for_platform_fee");
    }
  }

  creationAccountFingerprint(): string { return createHash("sha256").update(`${this.apiBaseUrl}\0${this.accessToken}`).digest("hex"); }

  async preparePayment(input: CreateProviderPaymentInput): Promise<CreateProviderPaymentInput> {
    this.validatePlatformFee(input);
    if (input.mercadoPagoFeeMode || !this.marketplaceSeller || (input.platformFeeCents ?? 0) <= 0) return input;
    // An OAuth token can belong to the integrator itself. A split to that same
    // account is rejected with 2059; all funds already reach the platform.
    // Never infer this from token syntax or merchant-supplied account IDs.
    const [sellerId, platformId] = this.platformAccount
      ? await Promise.all([this.authenticatedAccountId(input.merchantId), this.platformAccount.authenticatedAccountId(input.merchantId)])
      : [];
    return { ...input, mercadoPagoFeeMode: sellerId && platformId && sellerId === platformId ? "same_account" : "split" };
  }

  private authenticatedAccountId(merchantId: string): Promise<string | undefined> {
    this.accountIdPromise ??= (async () => {
      try {
        const response = await startWhatsAppPaymentRequest(merchantId, () => this.fetchImpl(`${this.apiBaseUrl.replace(/\/+$/, "")}/users/me`, {
          headers: { Authorization: `Bearer ${this.accessToken}`, accept: "application/json" },
          redirect: "error", signal: AbortSignal.timeout(5_000),
        }));
        if (!response.ok) return undefined;
        const user = await response.json() as { id?: unknown };
        const id = String(user.id ?? "");
        return /^[1-9]\d*$/.test(id) ? id : undefined;
      } catch { return undefined; }
    })();
    return this.accountIdPromise.then(id => {
      if (!id) this.accountIdPromise = undefined;
      return id;
    });
  }

  async readCancellationStatus(input: PendingPaymentCancellationInput): Promise<PendingPaymentCancellationResult> {
    assertStandardCancellationInput(input, "mercadopago", this.creationAccountFingerprint());
    const p = input.payment;
    if (p.method !== "pix" || !/^\d+$/.test(input.providerPaymentId)) return { state: "unsupported" };
    const response = await startWhatsAppPaymentRequest(input.payment.merchantId, () => this.fetchImpl(`${this.apiBaseUrl.replace(/\/+$/, "")}/v1/payments/${encodeURIComponent(input.providerPaymentId)}`, {
      headers: { Authorization: `Bearer ${this.accessToken}`, accept: "application/json" }, redirect: "error", signal: AbortSignal.timeout(15_000),
    }));
    if (!response.ok) throw new Error("payment_cancellation_status_unavailable");
    const payment = await response.json() as { id?: number | string; external_reference?: string; currency_id?: string;
      transaction_amount?: number; payment_method_id?: string; status?: string; metadata?: { intent_id?: string; merchant_id?: string; session_id?: string } };
    if (String(payment.id) !== input.providerPaymentId || payment.external_reference !== p.intentId || payment.currency_id !== "BRL" ||
        payment.payment_method_id !== "pix" || !exactCancellationAmount(payment.transaction_amount, p.amountCents) ||
        payment.metadata?.intent_id !== p.intentId || payment.metadata.merchant_id !== p.merchantId || payment.metadata.session_id !== p.sessionId) {
      throw new Error("payment_cancellation_identity_mismatch");
    }
    if (["approved", "refunded", "charged_back", "in_mediation", "authorized"].includes(payment.status ?? "")) return { state: "paid" };
    if (payment.status === "cancelled") return { state: "cancelled" };
    return { state: ["pending", "in_process"].includes(payment.status ?? "") ? "pending" : "unavailable" };
  }

  async cancelPendingPayment(input: PendingPaymentCancellationInput): Promise<PendingPaymentCancellationResult> {
    const before = await this.readCancellationStatus(input);
    if (before.state !== "pending") return before;
    const response = await startWhatsAppPaymentRequest(input.payment.merchantId, () => this.fetchImpl(`${this.apiBaseUrl.replace(/\/+$/, "")}/v1/payments/${encodeURIComponent(input.providerPaymentId)}`, {
      method: "PUT", headers: { Authorization: `Bearer ${this.accessToken}`, accept: "application/json", "content-type": "application/json",
        "X-Idempotency-Key": input.idempotencyKey }, body: JSON.stringify({ status: "cancelled" }), redirect: "error", signal: AbortSignal.timeout(15_000),
    }));
    if (!response.ok) return { state: "unknown" };
    return this.readCancellationStatus(input);
  }

  async recoverPayment(input: CreateProviderPaymentInput): Promise<CreateProviderPaymentOutput | null> {
    if (paymentMethodFromMethod(input.method) === "card") {
      return this.recoverHostedCardPreference(input);
    }
    const query = new URLSearchParams({ external_reference: input.intentId, limit: "100", sort: "date_created", criteria: "desc" });
    const response = await startWhatsAppPaymentRequest(input.merchantId, () => this.fetchImpl(`${this.apiBaseUrl.replace(/\/+$/, "")}/v1/payments/search?${query}`, {
      headers: { Authorization: `Bearer ${this.accessToken}`, accept: "application/json" }, redirect: "error", signal: AbortSignal.timeout(15_000),
    }));
    if (!response.ok) throw new Error("mercadopago_payment_recovery_failed");
    const body = await response.json() as { results?: MercadoPagoPayment[]; paging?: { total?: number } };
    if (!Array.isArray(body.results) || body.results.length > 1 || (body.paging?.total ?? 0) > 1) throw new Error("mercadopago_payment_recovery_ambiguous");
    const payment = body.results[0];
    if (!payment) return null;
    if (payment.external_reference !== input.intentId || payment.metadata?.intent_id !== input.intentId ||
      payment.metadata?.session_id !== input.sessionId || typeof payment.transaction_amount !== "number" || !Number.isFinite(payment.transaction_amount) ||
      Math.round(payment.transaction_amount * 100) !== input.amountCents || payment.currency_id !== input.currency) throw new Error("mercadopago_payment_recovery_mismatch");
    const id = String(payment.id ?? "");
    if (!id) throw new Error("mercadopago_payment_missing_id");
    return this.paymentOutput(input, payment);
  }

  private async paymentOutput(input: CreateProviderPaymentInput, payment: MercadoPagoPayment): Promise<CreateProviderPaymentOutput> {
    const id = String(payment.id ?? "").trim();
    if (!id) throw new Error("mercadopago_payment_missing_id");
    // Search/creation can return a partial payment. Hydrate the same payment,
    // never POST another charge just to obtain its Pix presentation data.
    if (input.method === "pix" && (!payment.point_of_interaction?.transaction_data?.qr_code?.trim() ||
      !payment.point_of_interaction?.transaction_data?.qr_code_base64?.trim())) {
      const response = await startWhatsAppPaymentRequest(input.merchantId, () => this.fetchImpl(`${this.apiBaseUrl.replace(/\/+$/, "")}/v1/payments/${encodeURIComponent(id)}`, {
        headers: { Authorization: `Bearer ${this.accessToken}`, accept: "application/json" },
        redirect: "error", signal: AbortSignal.timeout(15_000),
      }));
      if (!response.ok) throw new Error(`mercadopago_payment_details_failed:${response.status}`);
      const details = await response.json() as MercadoPagoPayment;
      if (String(details.id ?? "") !== id || details.external_reference !== input.intentId ||
        details.payment_method_id !== "pix" || typeof details.transaction_amount !== "number" ||
        Math.round(details.transaction_amount * 100) !== input.amountCents || details.currency_id !== input.currency) {
        throw new Error("mercadopago_payment_recovery_mismatch");
      }
      payment = details;
    }
    const qr = payment.point_of_interaction?.transaction_data;
    if (input.method === "pix" && !qr?.qr_code?.trim()) {
      throw new Error("mercadopago_pix_payload_unavailable");
    }
    return {
      providerPaymentId: id,
      status: "requires_action",
      buyerFacingPayload: {
        qrCodeCopyPaste: qr?.qr_code,
        encodedQrImage: qr?.qr_code_base64,
        invoiceUrl: qr?.ticket_url ?? payment.transaction_details?.external_resource_url,
        ...(payment.date_of_expiration ? { quoteExpiresAt: payment.date_of_expiration } : {}),
      },
    };
  }

  async readPaymentReceipt(input: ReadPaymentReceiptInput): Promise<AuthoritativePaymentReceipt> {
    if (input.marketplaceAccount || input.original.providerAccountFingerprint !== this.creationAccountFingerprint()) throw new Error("payment_receipt_account_mismatch");
    const response = await this.fetchImpl(this.apiBaseUrl.replace(/\/+$/, "") + "/v1/payments/" + encodeURIComponent(input.providerPaymentId), { method: "GET", redirect: "error", signal: AbortSignal.timeout(15000), headers: { accept: "application/json", Authorization: "Bearer " + this.accessToken } });
    if (!response.ok) throw new Error("payment_receipt_query_failed"); const payment = await response.json() as Record<string, unknown>; const original = input.original;
    if (String(payment.id) !== input.providerPaymentId || payment.status !== "approved" || payment.external_reference !== original.intentId || Math.round(Number(payment.transaction_amount) * 100) !== original.amountCents || payment.currency_id !== original.currency || typeof payment.live_mode !== "boolean" || typeof payment.date_approved !== "string" || !Number.isFinite(Date.parse(payment.date_approved))) throw new Error("payment_receipt_identity_mismatch");
    if (payment.payment_type_id === "bank_transfer" && payment.payment_method_id === "pix") throw new Error("payment_receipt_pix_modality_or_authorization_unavailable");
    if (!["credit_card", "debit_card"].includes(String(payment.payment_type_id)) || original.method !== "card") throw new Error("payment_receipt_instrument_unsupported");
    if (typeof payment.authorization_code !== "string" || !payment.authorization_code.trim()) throw new Error("payment_receipt_card_authorization_unavailable");
    return { provider: "mercadopago", accountFingerprint: input.providerAccountFingerprint!, environment: payment.live_mode ? "live" : "test", operationId: input.providerPaymentId, amountCents: original.amountCents, currency: original.currency, captured: true, instrument: payment.payment_type_id === "credit_card" ? "credit" : "debit", paidAt: payment.date_approved, authorizationCode: payment.authorization_code, authorizationKind: "card_authorization", brand: String(payment.payment_method_id), evidenceReference: "mercadopago:payment:" + input.providerPaymentId };
  }

  async fetchPaymentStatus(input: FetchPaymentStatusInput): Promise<FetchPaymentStatusOutput> {
    const base = this.apiBaseUrl.replace(/\/+$/, "");
    const res = await startWhatsAppPaymentRequest(input.merchantId, () => this.fetchImpl(`${base}/v1/payments/${encodeURIComponent(input.providerPaymentId)}`, {
      headers: {
        Authorization: `Bearer ${this.accessToken}`,
        accept: "application/json"
      },
      signal: AbortSignal.timeout(15_000)
    }));

    if (!res.ok) {
      const errorText = await res.text().catch(() => "");
      throw new Error(`mercadopago_payment_fetch_failed:${res.status}:${errorText}`);
    }

    const payment = (await res.json()) as {
      id?: number | string;
      status?: string;
      status_detail?: string;
      transaction_amount?: unknown;
      currency_id?: string;
      external_reference?: string;
    };
    if (payment.id !== undefined && String(payment.id) !== input.providerPaymentId) {
      throw new Error("mercadopago_payment_identity_mismatch");
    }
    const state = mercadoPagoStateFromStatus(
      typeof payment.status === "string" ? payment.status : undefined,
      typeof payment.status_detail === "string" ? payment.status_detail : undefined,
    );
    if (state === "approved" && String(payment.id ?? "") !== input.providerPaymentId) {
      throw new Error("mercadopago_payment_identity_mismatch");
    }
    const cents = typeof payment.transaction_amount === "number"
      ? Math.round(payment.transaction_amount * 100) : undefined;
    // Non-approved/chargeback observations retain their original numeric path.
    const approvedAmountCents = state === "approved" ? observedMercadoPagoApprovalCents(payment.transaction_amount)
      : typeof cents === "number" && Number.isSafeInteger(cents) && cents > 0 &&
        exactCancellationAmount(payment.transaction_amount, cents) ? cents : undefined;

    return {
      state,
      approvedAmountCents,
      currency: typeof payment.currency_id === "string" ? payment.currency_id : undefined,
      ...(payment.id === undefined ? {} : payment.status === "cancelled" && payment.status_detail === "expired"
        ? { failureReason: "provider_expired" as const }
        : payment.status === "cancelled" ? { failureReason: "provider_cancelled" as const }
        : payment.status === "rejected" ? { failureReason: "provider_rejected" as const } : {}),
      externalReference: typeof payment.external_reference === "string" ? payment.external_reference : undefined,
    };
  }

  async cancelPayment(input: FetchPaymentStatusInput): Promise<{ state: "cancelled" | "blocked" | "unknown" }> {
    // Hosted preferences have no atomic cancel operation. Keep them blocked.
    if (!/^\d+$/.test(input.providerPaymentId)) return { state: "blocked" };
    const url = `${this.apiBaseUrl.replace(/\/+$/, "")}/v1/payments/${encodeURIComponent(input.providerPaymentId)}`;
    const headers = { Authorization: `Bearer ${this.accessToken}`, accept: "application/json", "Content-Type": "application/json" };
    const current = await startWhatsAppPaymentRequest(input.merchantId, () => this.fetchImpl(url, { headers, redirect: "error", signal: AbortSignal.timeout(15_000) }));
    if (!current.ok) return { state: "unknown" };
    const payment = await current.json() as { status?: string };
    if (payment.status === "cancelled") return { state: "cancelled" };
    if (payment.status !== "pending") return { state: "blocked" };
    const response = await startWhatsAppPaymentRequest(input.merchantId, () => this.fetchImpl(url, { method: "PUT", headers, body: JSON.stringify({ status: "cancelled" }),
      redirect: "error", signal: AbortSignal.timeout(15_000) }));
    if (!response.ok) return { state: "unknown" };
    return { state: (await response.json() as { status?: string }).status === "cancelled" ? "cancelled" : "unknown" };
  }

  async createPayment(input: CreateProviderPaymentInput): Promise<CreateProviderPaymentOutput> {
    input = await this.preparePayment(input);
    const base = this.apiBaseUrl.replace(/\/+$/, "");
    const paymentMethod = paymentMethodFromMethod(input.method);
    if (paymentMethod === "card") {
      return this.createHostedCardCheckout(input, base);
    }

    const body: Record<string, unknown> = {
      external_reference: input.intentId,
      transaction_amount: majorUnitsFromCents(input.amountCents),
      description: input.description ?? `Checkout ${input.sessionId}`,
      payment_method_id: paymentMethod,
      payer: payerFor(input),
      ...(notificationUrlFor(input) ? { notification_url: notificationUrlFor(input) } : {}),
      ...(this.marketplaceSeller && input.mercadoPagoFeeMode !== "same_account" && (input.platformFeeCents ?? 0) > 0 ? { application_fee: majorUnitsFromCents(input.platformFeeCents!) } : {}),
      metadata: {
        intent_id: input.intentId,
        merchant_id: input.merchantId,
        session_id: input.sessionId
      }
    };

    let res: Response;
    try {
      res = await startWhatsAppPaymentRequest(input.merchantId, () => this.fetchImpl(`${base}/v1/payments`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.accessToken}`,
          "content-type": "application/json",
          "X-Idempotency-Key": input.providerIdempotencyKey ?? input.intentId,
          accept: "application/json"
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15_000)
      }));
    } catch (error) {
      // A lost response may already have created the charge. Recover using GET
      // before making the buyer retry, preserving the original intent and key.
      const recovered = await this.recoverPayment(input).catch(() => null);
      if (recovered) return recovered;
      throw error;
    }

    if (!res.ok) {
      if (res.status >= 500 || res.status === 408 || res.status === 409) {
        const recovered = await this.recoverPayment(input).catch(() => null);
        if (recovered) return recovered;
      }
      const failure = await res.json().catch(() => null) as { cause?: Array<{ code?: unknown }> } | null;
      const codes = Array.isArray(failure?.cause)
        ? failure.cause.map(cause => String(cause?.code ?? "")).filter(code => /^[a-zA-Z0-9_-]{1,60}$/.test(code)).slice(0, 4)
        : [];
      if (res.status === 400 && codes.includes("2059")) {
        throw new PaymentCreationRejectedError("mercadopago_oauth_required_for_platform_fee", "2059");
      }
      if (res.status === 400 && input.method === "pix" && codes.includes("13253")) {
        throw new PaymentCreationRejectedError("mercadopago_pix_key_required", "13253");
      }
      throw new Error(`mercadopago_payment_create_failed:${res.status}${codes.length ? `:${codes.join(",")}` : ""}`);
    }

    return this.paymentOutput(input, await res.json() as MercadoPagoPayment);
  }

  /**
   * Card data is collected by Mercado Pago Checkout Pro. This deliberately
   * avoids a transparent-card fallback: neither PAN nor CVV reaches Zyon.
   */
  private async createHostedCardCheckout(
    input: CreateProviderPaymentInput,
    base: string,
  ): Promise<CreateProviderPaymentOutput> {
    const body: Record<string, unknown> = {
      external_reference: input.intentId,
      items: [{
        id: input.intentId,
        title: input.description ?? `Checkout ${input.sessionId}`,
        quantity: 1,
        currency_id: input.currency,
        unit_price: majorUnitsFromCents(input.amountCents),
      }],
      payer: input.payerEmail ? payerFor(input) : undefined,
      payment_methods: {
        // Keep the hosted experience on the card rail chosen in Zyon. Mercado
        // Pago account balance cannot be excluded by their platform, but Pix
        // and boleto are excluded from this card-specific preference.
        excluded_payment_types: [{ id: "ticket" }, { id: "bank_transfer" }],
      },
      ...(notificationUrlFor(input) ? { notification_url: notificationUrlFor(input) } : {}),
      ...(this.marketplaceSeller && input.mercadoPagoFeeMode !== "same_account" && (input.platformFeeCents ?? 0) > 0
        ? { marketplace_fee: majorUnitsFromCents(input.platformFeeCents!) }
        : {}),
      metadata: {
        intent_id: input.intentId,
        merchant_id: input.merchantId,
        session_id: input.sessionId,
      },
    };
    if (!body.payer) delete body.payer;

    const res = await startWhatsAppPaymentRequest(input.merchantId, () => this.fetchImpl(`${base}/checkout/preferences`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.accessToken}`,
        "content-type": "application/json",
        "X-Idempotency-Key": input.providerIdempotencyKey ?? input.intentId,
        accept: "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    }));
    if (!res.ok) throw new Error(`mercadopago_checkout_preference_create_failed:${res.status}`);
    const preference = await res.json() as { id?: string; init_point?: string; sandbox_init_point?: string };
    const providerPaymentId = typeof preference.id === "string" ? preference.id : "";
    const invoiceUrl = this.hostedCheckoutUrl(preference);
    if (!providerPaymentId || !invoiceUrl) throw new Error("mercadopago_checkout_preference_missing_redirect");
    return {
      providerPaymentId,
      status: "requires_action",
      buyerFacingPayload: { invoiceUrl },
    };
  }

  private async recoverHostedCardPreference(input: CreateProviderPaymentInput): Promise<CreateProviderPaymentOutput | null> {
    const query = new URLSearchParams({ external_reference: input.intentId, limit: "100" });
    const response = await startWhatsAppPaymentRequest(input.merchantId, () => this.fetchImpl(`${this.apiBaseUrl.replace(/\/+$/, "")}/checkout/preferences/search?${query}`, {
      headers: { Authorization: `Bearer ${this.accessToken}`, accept: "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    }));
    if (!response.ok) throw new Error("mercadopago_preference_recovery_failed");
    const result = await response.json() as {
      results?: Array<{
        id?: string;
        external_reference?: string;
        init_point?: string;
        sandbox_init_point?: string;
      }>;
      paging?: { total?: number };
    };
    if (!Array.isArray(result.results) || result.results.length > 1 || (result.paging?.total ?? 0) > 1) {
      throw new Error("mercadopago_preference_recovery_ambiguous");
    }
    const preference = result.results[0];
    if (!preference) return null;
    if (preference.external_reference !== input.intentId) {
      throw new Error("mercadopago_preference_recovery_mismatch");
    }
    const providerPaymentId = typeof preference.id === "string" ? preference.id : "";
    const invoiceUrl = this.hostedCheckoutUrl(preference);
    if (!providerPaymentId || !invoiceUrl) throw new Error("mercadopago_preference_recovery_mismatch");
    return { providerPaymentId, status: "requires_action", buyerFacingPayload: { invoiceUrl } };
  }

  private hostedCheckoutUrl(preference: { init_point?: string; sandbox_init_point?: string }): string {
    const usesTestCredential = /^TEST-/i.test(this.accessToken);
    const primary = usesTestCredential ? preference.sandbox_init_point : preference.init_point;
    const fallback = usesTestCredential ? preference.init_point : preference.sandbox_init_point;
    return typeof primary === "string"
      ? primary
      : typeof fallback === "string"
        ? fallback
        : "";
  }

  async refundPayment(input: { merchantId: string; providerPaymentId: string; amountCents: number; reason?: string; idempotencyKey?: string }) {
    const res = await startWhatsAppPaymentRequest(input.merchantId, () => this.fetchImpl(`https://api.mercadopago.com/v1/payments/${encodeURIComponent(input.providerPaymentId)}/refunds`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.accessToken}`,
        ...(input.idempotencyKey ? { "X-Idempotency-Key": input.idempotencyKey } : {}),
      },
      body: JSON.stringify({ amount: input.amountCents / 100 }),
      signal: AbortSignal.timeout(15_000)
    }));
    if (!res.ok) {
      const err = await res.text().catch(() => "");
      throw new Error(`mercadopago_refund_failed: ${res.status} ${err}`);
    }
    const data = await res.json();
    return { refundId: data.id?.toString() ?? input.providerPaymentId, status: "succeeded" as const };
  }
}
