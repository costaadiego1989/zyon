import { useState, useEffect, useCallback, useMemo, useRef, useId, useContext, type ReactNode } from "react";
import { cardLabels, cardStep, submitCard, type CardStep } from "@/lib/card-payment";
import { copyPix, pixLabels } from "@/lib/pix-recovery";
import { CheckoutProductDetailContext } from "@/lib/checkout-product-detail-context";
import { createPortal } from "react-dom";
import { paymentRequiresCpf } from "@/lib/payment-contact";
import { paymentChoicesForConfig, useCheckoutStore, crossSellQuotationKey, CROSS_SELL_REVIEW_REQUIRED_MESSAGE, CROSS_SELL_UNCERTAIN_MESSAGE } from "@/store/checkout-store";
import { confirmCryptoPayment } from "@/api/payment";
import { PulseAgentOrb } from "../PulseAgentOrb";
import { PerimeterBorder } from "../PerimeterBorder";
import type { ChatBlock } from "@/api/checkout-session";
import { loadStripe } from "@stripe/stripe-js";
import { Elements, CardElement, useStripe, useElements } from "@stripe/react-stripe-js";
import { trackEvent } from "@/lib/tracking";
import { translateShippingLabel } from "./helpers";
import { buyerServiceFeeCopy, checkoutLocale } from "@/lib/checkout-totals";
import { standaloneCrossSellCardKey, standaloneCrossSellSelection, standaloneCrossSellPrice, type StandaloneCrossSellProduct } from "@/lib/cross-sell-standalone";
import { canonicalCommercialNotice, type NormalCheckoutCrossSellQuote } from "@zyon/contracts";
import { CheckoutServiceBookingBlock } from "../checkout/CheckoutServiceBookingBlock";

function BuyerServiceFeeNotice() {
  const serviceFee = useCheckoutStore((s) => s.cart.serviceFee);
  const language = useCheckoutStore((s) => s.agent.language);
  if (serviceFee <= 0) return null;
  const copy = buyerServiceFeeCopy(language);
  const feeLabel = new Intl.NumberFormat(checkoutLocale(language), { style: "currency", currency: "BRL" }).format(serviceFee);
  return (
    <p data-testid="buyer-service-fee-notice" style={{ fontSize: "11px", color: "var(--mut)", margin: "8px 0 0", lineHeight: 1.4 }}>
      <strong>{copy.label}: {feeLabel}.</strong> {copy.notice}
    </p>
  );
}

function PaymentPanel({
  title,
  description,
  totalLabel,
  children,
  status,
}: {
  title: string;
  description: string;
  totalLabel?: string | null;
  children?: ReactNode;
  status?: string;
}) {
  const labels = pixLabels(useCheckoutStore(s => s.agent.language));
  return (
    <section data-neu="surface" className="checkout-payment-panel" aria-label={title}>
      <header className="checkout-payment-panel__header">
        <span className="checkout-payment-panel__mark" aria-hidden="true">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
            <rect x="4" y="7" width="16" height="12" rx="2.5" />
            <path d="M8 7V5.8a4 4 0 0 1 8 0V7" />
            <path d="M8 13h8" />
          </svg>
        </span>
        <div>
          <p className="checkout-payment-panel__eyebrow">{labels.secure}</p>
          <h3>{title}</h3>
        </div>
      </header>
      <p className="checkout-payment-panel__description" aria-live="polite">{description}</p>
      {totalLabel && (
        <div className="checkout-payment-panel__total">
          <span>{labels.total}</span>
          <strong>{totalLabel}</strong>
        </div>
      )}
      <BuyerServiceFeeNotice />
      {children && <div className="checkout-payment-panel__body">{children}</div>}
      {status && (
        <footer className="checkout-payment-panel__status" aria-live="polite">
          <span aria-hidden="true" />
          {status}
        </footer>
      )}
    </section>
  );
}

function PaymentCompleted({ description }: { description?: string }) {
  const labels = pixLabels(useCheckoutStore(s => s.agent.language));
  return (
    <section data-neu="surface" className="checkout-payment-panel checkout-payment-panel--completed" aria-label={labels.confirmed}>
      <span className="checkout-payment-panel__success" aria-hidden="true">✓</span>
      <div>
        <h3>{labels.confirmed}</h3>
        <p>{description ?? labels.order}</p>
      </div>
    </section>
  );
}

function CheckoutPriceReviewBlock({ fingerprint }: { fingerprint: unknown }) {
  const pending = useCheckoutStore(s => s.pendingPriceReview);
  const busy = useCheckoutStore(s => s.paymentSubmitting || s.cartUpdating);
  const confirm = useCheckoutStore(s => s.confirmUpdatedOrder);
  if (!pending || pending.review.confirmation_fingerprint !== fingerprint) return null;
  const total = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(pending.review.total_to_pay_cents / 100);
  return <PaymentPanel title="Confira o novo total" totalLabel={total}
    description="O pedido está sem o desconto anterior. Confirme este valor para continuar com o pagamento.">
    <button type="button" data-neu="control" className="checkout-payment-panel__action" disabled={busy}
      onClick={() => { void confirm(pending.review.confirmation_fingerprint); }}>
      {busy ? "Preparando pagamento..." : `Confirmar pedido de ${total}`}
    </button>
  </PaymentPanel>;
}

function CartSummaryBlock({ data }: { data?: Record<string, unknown> }) {
  if (!data) return null;
  const items = (data.items as Array<{ name: string; qty?: number; quantity?: number; total?: string; price?: number }>) ?? [];
  const total = data.total as number | undefined;
  const discount = data.discount as number | undefined;

  const formatPrice = (v: number) =>
    new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(v);

  return (
    <div data-neu="surface" style={{ padding: "12px", borderRadius: "10px", background: "var(--card)", border: "1px solid var(--bd)" }}>
      <div style={{ fontSize: "13px", fontWeight: 600, marginBottom: "8px" }}>Resumo do carrinho</div>
      {items.map((item, i) => (
        <div key={i} style={{ display: "flex", justifyContent: "space-between", fontSize: "12px", color: "var(--mut)", padding: "4px 0" }}>
          <span>{item.name} x{item.qty ?? item.quantity ?? 1}</span>
          <span>{item.total ?? (item.price != null ? formatPrice(item.price) : "")}</span>
        </div>
      ))}
      {discount != null && discount > 0 && (
        <div style={{ display: "flex", justifyContent: "space-between", fontSize: "12px", color: "var(--aacp-accent-text, var(--aacp-accent, #0f766e))", padding: "4px 0" }}>
          <span>Desconto</span>
          <span>-{formatPrice(discount)}</span>
        </div>
      )}
      {total != null && (
        <div style={{ display: "flex", justifyContent: "space-between", fontSize: "13px", fontWeight: 600, borderTop: "1px solid var(--bd)", paddingTop: "8px", marginTop: "8px" }}>
          <span>Total</span>
          <span>{formatPrice(total)}</span>
        </div>
      )}
    </div>
  );
}

function ShippingOptionsBlock({ options, selectionMode }: { options?: unknown; selectionMode?: unknown }) {
  const sendMessage = useCheckoutStore((s) => s.sendMessage);
  const selectShipping = useCheckoutStore((s) => s.selectShipping);
  const selectedShipping = useCheckoutStore((s) => s.cart.shipping);
  const cartUpdating = useCheckoutStore((s) => s.cartUpdating);
  const chatBusy = useCheckoutStore((s) => s.isTyping || Boolean(s.chatRecovery));
  const preference = useCheckoutStore((s) => s.oneBuyClickPreferences?.shippingPreference);
  const opts = ((options as Array<{ key: string; label: string; tag?: string; sub?: string; cost?: number }>) ?? [])
    .filter((o) => o && o.key && o.label)
    .sort((left, right) => shippingPriority(left, preference) - shippingPriority(right, preference));

  const handleSelect = async (opt: (typeof opts)[0]) => {
    if (selectionMode === "chat") {
      await sendMessage(`Entrega · ${opt.label}`);
      return;
    }
    const selected = await selectShipping({ key: opt.key, label: translateShippingLabel(opt.label) });
    if (!selected) return;
    void sendMessage(`Entrega · ${translateShippingLabel(opt.label)}`);
  };

  const formatPrice = (v: number) =>
    new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(v);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
      <div style={{ fontSize: "12px", fontWeight: 600, color: "var(--tx)" }}>Escolha o frete:</div>
      {opts.map((opt) => (
        <button data-neu="choice"
          key={opt.key}
          disabled={cartUpdating || (selectionMode === "chat" && chatBusy)}
          aria-pressed={selectedShipping?.key === opt.key}
          onClick={() => void handleSelect(opt)}
          style={{
            padding: "10px 12px",
            borderRadius: "10px",
            border: selectedShipping?.key === opt.key ? "1px solid var(--aacp-accent, #0f766e)" : "1px solid var(--bd)",
            background: selectedShipping?.key === opt.key ? "color-mix(in srgb, var(--aacp-accent, #0f766e) 9%, var(--chip))" : "var(--chip)",
            color: "var(--tx)",
            cursor: cartUpdating ? "wait" : "pointer",
            textAlign: "left",
            fontSize: "13px",
            opacity: cartUpdating && selectedShipping?.key !== opt.key ? 0.58 : 1,
          }}
        >
          <div style={{ fontWeight: 600, display: "flex", justifyContent: "space-between" }}>
            <span>{translateShippingLabel(opt.label)}</span>
            <span style={{ fontSize: "12px", color: "var(--aacp-accent-text, var(--aacp-accent, #0f766e))" }}>
              {opt.cost === 0 ? "Grátis" : opt.cost != null ? formatPrice(opt.cost / 100) : ""}
            </span>
          </div>
          {preference && opts[0]?.key === opt.key && <div style={{ fontSize: "10px", fontWeight: 700, color: "var(--aacp-accent-text, var(--aacp-accent))", marginTop: "3px" }}>Prioridade da compra rápida</div>}
          {opt.sub && <div style={{ fontSize: "11px", color: "var(--mut)", marginTop: "2px" }}>{opt.sub}</div>}
          {selectedShipping?.key === opt.key && <div style={{ fontSize: "10px", fontWeight: 700, color: "var(--aacp-accent-text, var(--aacp-accent))", marginTop: "4px" }}>Frete selecionado</div>}
        </button>
      ))}
    </div>
  );
}

function shippingPriority(
  option: { sub?: string; cost?: number },
  preference: "fastest" | "cheapest" | undefined,
): number {
  if (!preference) return 0;
  if (preference === "cheapest") return option.cost ?? Number.MAX_SAFE_INTEGER;
  const days = Number(option.sub?.match(/(\d+)\s*dias?/i)?.[1]);
  return Number.isFinite(days) ? days : Number.MAX_SAFE_INTEGER;
}

function PaymentMethodsBlock({ methods }: { methods?: unknown }) {
  const changePaymentMethod = useCheckoutStore((s) => s.changePaymentMethod);
  const paymentCreating = useCheckoutStore((s) => s.paymentCreating);
  const isTyping = useCheckoutStore((s) => s.isTyping);
  const selectedPaymentMethod = useCheckoutStore((s) => s.selectedPaymentMethod);
  const merchantPaymentConfig = useCheckoutStore((s) => s.merchantPaymentConfig);
  const preference = useCheckoutStore((s) => s.oneBuyClickPreferences?.paymentPreference);
  const choices = paymentChoicesForConfig(merchantPaymentConfig);
  const permittedKeys = new Set(choices.map((method) => method.key));
  const requested = Array.isArray(methods) ? methods as Array<{ key: string; label: string; sub?: string }> : [];
  const meths = [...requested, ...choices.filter((choice) => !requested.some((method) => method.key === choice.key))]
    .filter((method) => permittedKeys.has(method.key))
    .sort((left, right) => paymentPriority(left.key, preference) - paymentPriority(right.key, preference));

  const handleSelect = (method: (typeof meths)[0]) => {
    void changePaymentMethod(method.key as "pix" | "boleto" | "credito" | "debito" | "crypto");
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
      <div style={{ fontSize: "12px", fontWeight: 600, color: "var(--tx)" }}>Forma de pagamento:</div>
      <BuyerServiceFeeNotice />
      {meths.map((m) => (
        <button data-neu="choice"
          key={m.key}
          disabled={paymentCreating || isTyping}
          aria-pressed={selectedPaymentMethod === m.key}
          onClick={() => handleSelect(m)}
          style={{
            padding: "10px 12px",
            borderRadius: "10px",
            border: "1px solid var(--bd)",
            background: "var(--chip)",
            color: "var(--tx)",
            cursor: "pointer",
            textAlign: "left",
            fontSize: "13px",
          }}
        >
          <div style={{ fontWeight: 600 }}>{m.label}</div>
          {m.sub && <div style={{ fontSize: "11px", color: "var(--mut)" }}>{m.sub}</div>}
        </button>
      ))}
    </div>
  );
}

function paymentPriority(
  method: string,
  preference: "pix" | "card" | undefined,
): number {
  if (!preference) return 0;
  const preferred = preference === "card" ? "credito" : "pix";
  return method === preferred ? 0 : 1;
}

function PixPaymentBlock({ data }: { data?: Record<string, unknown> }) {
  const poll = useCheckoutStore(s => s.pollPayment);
  const stop = useCheckoutStore(s => s.stopPolling);
  const check = useCheckoutStore(s => s.checkPayment);
  const method = useCheckoutStore(s => s.changePaymentMethod);
  const intent = useCheckoutStore(s => s.paymentIntent);
  const language = useCheckoutStore(s => s.agent.language);
  const completed = useCheckoutStore(s => s.status === "completed");
  const busy = useCheckoutStore(s => s.isTyping || s.paymentCreating || s.paymentSubmitting || s.cartUpdating);
  const checking = useCheckoutStore(s => !!s.paymentCheck);
  const labels = pixLabels(language);
  const [copyState, setCopyState] = useState<"ready" | "copied" | "manual">("ready");
  const [, refreshTime] = useState(0);
  const id = intent?.method === "pix" && intent.intent_id === data?.intent_id ? intent.intent_id : undefined;
  const expiry = intent?.expires_at_unix ?? data?.expires_at_unix;
  const deadline = typeof expiry === "number" && Number.isSafeInteger(expiry) && expiry > 0 && expiry < 8640000000000
    ? expiry * 1000 : undefined;
  const elapsed = deadline !== undefined && Date.now() >= deadline;
  const recovery = intent?.pix_recovery;
  const showCode = !elapsed && !recovery && !intent?.verification &&
    (intent?.status === "pending" || intent?.status === "requires_action");
  useEffect(() => {
    if (!id || completed || recovery) return;
    poll();
    void check();
    return stop;
  }, [id, check, poll, stop, completed, recovery]);
  useEffect(() => {
    if (!id || !deadline || recovery || completed) return;
    if (elapsed) { void check(); return; }
    const tick = () => refreshTime(n => n + 1);
    const timer = window.setTimeout(tick, Math.min(2147483647, Math.max(1, deadline - Date.now())));
    document.addEventListener("visibilitychange", tick);
    return () => { clearTimeout(timer); document.removeEventListener("visibilitychange", tick); };
  }, [id, deadline, elapsed, recovery, completed, check]);
  useEffect(() => {
    if (copyState !== "copied") return;
    const timer = setTimeout(() => setCopyState("ready"), 2000);
    return () => clearTimeout(timer);
  }, [copyState]);

  if (!id || !data || !intent) return null;
  if (completed) return <PaymentCompleted />;
  const amount = intent.amount_cents ?? data.amount_cents;
  const locale = checkoutLocale(language);
  const total = typeof amount === "number" && Number.isSafeInteger(amount) && amount > 0
    ? new Intl.NumberFormat(locale, { style: "currency", currency: "BRL" }).format(amount / 100) : null;
  const code = typeof data.pix_code === "string" ? data.pix_code : "";
  const open = safeInvoiceUrl(data.invoice_url);
  const handleCopy = async () => {
    if (!code || !showCode || (deadline && Date.now() >= deadline)) return;
    const copied = await copyPix(code);
    setCopyState(copied ? "copied" : "manual");
  };

  return (
    <PaymentPanel title="Pix" totalLabel={total}
      description={showCode ? labels.instructions : recovery ? labels[recovery] :
        elapsed && !intent.verification ? labels.pending : labels.unknown}
      status={showCode ? labels.waiting : undefined}>
      {showCode ? <>
        {deadline && <time dateTime={new Date(deadline).toISOString()}>
          {labels.expires} {new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" }).format(deadline)}
        </time>}
        {data.pix_qr_url ? <div className="checkout-payment-panel__qr">
          <img src={String(data.pix_qr_url)} alt="QR Code Pix" />
        </div> : null}
        {code && <div className="checkout-payment-panel__code">
          <code>{code.slice(0, 50)}…</code>
          <button type="button" data-neu="primary" onClick={handleCopy} aria-live="polite">
            {copyState === "copied" ? labels.copied : labels.copy}
          </button>
        </div>}
        {copyState === "manual" && <label role="status">{labels.manual}
          <textarea aria-label={labels.code} value={code} readOnly rows={4}
            style={{ width: "100%", boxSizing: "border-box" }}
            onFocus={e => e.currentTarget.select()} onClick={e => e.currentTarget.select()} />
        </label>}
        {open && <a className="checkout-payment-panel__action" data-neu="control" href={open}
          target="_blank" rel="noopener noreferrer">{labels.open}</a>}
      </> : recovery ?
        <button className="checkout-payment-panel__action" data-neu="primary" type="button"
          disabled={busy || checking} onClick={() => void method("pix")}>{labels.retry}</button>
        : <button className="checkout-payment-panel__action" data-neu="control" type="button"
          disabled={busy || checking} onClick={() => void check()}>{checking ? labels.checking : labels.check}</button>}
    </PaymentPanel>
  );
}

function safeInvoiceUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

function BoletoPaymentBlock({ data }: { data?: Record<string, unknown> }) {
  const pollPayment = useCheckoutStore((s) => s.pollPayment);
  const stopPolling = useCheckoutStore((s) => s.stopPolling);
  const status = useCheckoutStore((s) => s.status);
  const language = useCheckoutStore((s) => s.agent.language);
  const invoiceUrl = safeInvoiceUrl(data?.invoice_url);
  const hostedCard = data?.hosted_card === true;
  const amountCents = data?.amount_cents;
  const totalLabel = typeof amountCents === "number" && Number.isSafeInteger(amountCents) && amountCents > 0
    ? new Intl.NumberFormat(checkoutLocale(language), { style: "currency", currency: "BRL" }).format(amountCents / 100)
    : null;

  useEffect(() => {
    if (!invoiceUrl) return;
    pollPayment();
    return () => stopPolling();
  }, [invoiceUrl, pollPayment, stopPolling]);

  if (!invoiceUrl) {
    return (
      <section data-neu="surface" className="checkout-payment-panel checkout-payment-panel--error" role="alert">
        <h3>Pagamento indisponível</h3>
        <p>Não foi possível abrir o pagamento com segurança. Escolha outra forma de pagamento.</p>
      </section>
    );
  }

  if (status === "completed") {
    return <PaymentCompleted />;
  }

  return (
    <PaymentPanel
      title={hostedCard ? "Cartão de crédito" : "Boleto"}
      description={hostedCard
        ? "Você será direcionado à página segura do provedor para informar o cartão."
        : "Abra o boleto em uma nova aba. A compensação será confirmada aqui."}
      totalLabel={totalLabel}
      status={hostedCard ? "Aguardando a confirmação do provedor" : "Aguardando a compensação do boleto"}
    >
      <a data-neu="primary" className="checkout-payment-panel__action" href={invoiceUrl} target="_blank" rel="noopener noreferrer">
        {hostedCard ? "Continuar para o pagamento seguro" : "Abrir boleto seguro"}
        <span aria-hidden="true">↗</span>
      </a>
      <p className="checkout-payment-panel__hint">O pedido só é confirmado depois da aprovação do pagamento.</p>
    </PaymentPanel>
  );
}

function StripeCardBlockForm({
  clientSecret,
  intentId,
  totalLabel,
}: {
  clientSecret: string;
  intentId: string;
  totalLabel: string;
}) {
  const stripe = useStripe();
  const elements = useElements();
  const [loading, setLoading] = useState(false);
  const [step, setStep] = useState<CardStep>();
  const api = useCheckoutStore(s => s.api);
  const brand = useCheckoutStore(s => s.brand);
  const language = useCheckoutStore(s => s.agent.language);
  const labels = cardLabels(language);
  const editing = useCheckoutStore(s => s.cartUpdating || s.isTyping || s.paymentSubmitting || s.paymentCreating);
  const completed = useCheckoutStore(s => s.status === "completed");
  const needsCard = step === "details" || step === "declined";
  useEffect(() => {
    if (!stripe || completed) return;
    let active = true;
    setStep(undefined);
    void stripe.retrievePaymentIntent(clientSecret).then(({ paymentIntent }) => {
      if (active) setStep(cardStep(paymentIntent));
    }).catch(() => { if (active) setStep("unavailable"); });
    return () => { active = false; };
  }, [stripe, clientSecret, completed]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const current = () => {
      const state = useCheckoutStore.getState();
      return state.api === api && state.status === "active" && !state.cartUpdating &&
        (!state.paymentIntent || state.paymentIntent.intent_id === intentId);
    };
    if (!api || !stripe || !elements || !step || loading || editing || !current() ||
        useCheckoutStore.getState().paymentSubmitting) return;
    setLoading(true);
    useCheckoutStore.setState({ paymentSubmitting: true });
    try {
      const next = await submitCard(stripe, clientSecret, step, elements.getElement(CardElement), current);
      if (!current()) return;
      setStep(next);
      if (next !== "received") return;
      const confirmed = await api.confirmStripePayment(intentId);
      if (!current() || confirmed.status !== "approved" || confirmed.intent_id !== intentId) return;
      useCheckoutStore.getState().stopPolling();
      useCheckoutStore.setState(s => ({ status: "completed", cart: { ...s.cart, status: "paid" } }));
      void trackEvent("order_completed", { intent_id: intentId });
    } catch {
      if (current()) setStep(previous => previous === "received" ? previous : "unavailable");
    } finally {
      if (useCheckoutStore.getState().api === api) useCheckoutStore.setState({ paymentSubmitting: false });
      setLoading(false);
    }
  };

  if (completed) return <PaymentCompleted />;
  return (
    <form className="checkout-payment-panel__stripe-form" onSubmit={handleSubmit}>
      <p role="status">{step ? labels[step] : labels.checking}</p>
      {needsCard && <div className="checkout-payment-panel__card-field">
        <CardElement
          options={{
            style: {
              base: {
                fontSize: "14px",
                color: brand?.textColor || (brand?.mode === "dark" ? "#f1f5f9" : "#111827"),
                fontFamily: brand?.fontFamily || "Inter, sans-serif",
                "::placeholder": {
                  color: brand?.mutedTextColor || (brand?.mode === "dark" ? "#94a3b8" : "#64748b"),
                },
              },
              invalid: {
                color: "#c92a2a",
              },
            },
          }}
        />
      </div>}
      {step !== "cancelled" && <button data-neu="control"
        className="checkout-payment-panel__action"
        type="submit"
        disabled={!stripe || !step || editing || loading}
      >
        {loading || !step ? labels.checking : step === "authenticate" ? labels.authorize
          : needsCard || step === "confirm" ? `${labels.pay} ${totalLabel}` : labels.check}
      </button>}
    </form>
  );
}

const stripePromiseCache = new Map<string, ReturnType<typeof loadStripe>>();
function getStripePromise(publishableKey: string, stripeAccountId?: string) {
  const cacheKey = `${publishableKey}:${stripeAccountId ?? "platform"}`;
  let p = stripePromiseCache.get(cacheKey);
  if (!p) {
    p = loadStripe(publishableKey, stripeAccountId ? { stripeAccount: stripeAccountId } : undefined);
    stripePromiseCache.set(cacheKey, p);
  }
  return p;
}

function StripeCardBlock({ data }: { data?: Record<string, unknown> }) {
  const language = useCheckoutStore((s) => s.agent.language);
  const clientSecret = data?.stripe_client_secret as string | undefined;
  const publishableKey = data?.stripe_publishable_key as string | undefined;
  const stripeAccountId = data?.stripe_account_id as string | undefined;
  const intentId = data?.intent_id as string | undefined;
  const amountCents = data?.amount_cents;
  const elementsOptions = useMemo(() => ({ clientSecret }), [clientSecret]);

  if (!clientSecret || !publishableKey || !intentId || typeof amountCents !== "number" || !Number.isSafeInteger(amountCents) || amountCents <= 0) {
    return (
      <section data-neu="surface" className="checkout-payment-panel checkout-payment-panel--error" role="alert">
        <h3>Pagamento indisponível</h3>
        <p>Não foi possível carregar os dados necessários. Escolha outra forma de pagamento.</p>
      </section>
    );
  }

  const stripePromise = getStripePromise(publishableKey, stripeAccountId);
  const totalLabel = new Intl.NumberFormat(checkoutLocale(language), { style: "currency", currency: "BRL" }).format(amountCents / 100);

  return (
    <PaymentPanel
      title={cardLabels(language).title}
      description={cardLabels(language).summary}
      totalLabel={totalLabel}
    >
      <Elements stripe={stripePromise} options={elementsOptions}>
        <StripeCardBlockForm clientSecret={clientSecret} intentId={intentId} totalLabel={totalLabel} />
      </Elements>
    </PaymentPanel>
  );
}

function OrderConfirmationBlock({ data }: { data?: Record<string, unknown> }) {
  if (!data) return null;
  return (
    <div data-neu="surface" style={{ padding: "16px", borderRadius: "12px", background: "var(--card)", border: "1px solid var(--aacp-accent, #0f766e)", textAlign: "center" }}>
      <div style={{ display: "flex", justifyContent: "center", marginBottom: "12px" }}>
        <div style={{ animation: "bounce 0.6s ease infinite alternate" }}>
          <PulseAgentOrb placement="chatBubble" active />
        </div>
      </div>
      <div style={{ fontSize: "28px", marginBottom: "6px" }}>✓</div>
      <div style={{ fontSize: "15px", fontWeight: 700, color: "var(--tx)" }}>
        {(data.title as string) || "Pedido confirmado!"}
      </div>
      {data.order_id ? (
        <div style={{ fontSize: "12px", color: "var(--mut)", marginTop: "4px" }}>
          Pedido #{String(data.order_id)}
        </div>
      ) : null}
      {data.message ? (
        <div style={{ fontSize: "13px", color: "var(--mut)", marginTop: "8px", lineHeight: 1.4 }}>
          {String(data.message)}
        </div>
      ) : null}
    </div>
  );
}

type CrossSellProduct = StandaloneCrossSellProduct & { name: string; price?: number; image?: string; productId?: string };

const formatCrossSellPrice = (v: number) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(v);
function CrossSellBlock({ data }: { data?: Record<string, unknown> }) {
  const openDetail = useContext(CheckoutProductDetailContext);
  const sendMessage = useCheckoutStore((s) => s.sendMessage);
  const acceptCrossSell = useCheckoutStore((s) => s.acceptCrossSell);
  const api = useCheckoutStore((s) => s.api);
  const cartUpdating = useCheckoutStore((s) => s.cartUpdating);
  const recoveryRequired = useCheckoutStore((s) => s.crossSellRecoveryRequired);
  const staleQuotes = useCheckoutStore((s) => s.staleCrossSellQuotes);
  const [dismissedQuotation, setDismissedQuotation] = useState<string | null>(null);
  const [pending, setPending] = useState<{ quotation: string; sku: string } | null>(null);
  const [standalone, setStandalone] = useState<{ quotation: string; cards: Record<string, { quote?: NormalCheckoutCrossSellQuote; price?: number; unavailable?: true }> }>({ quotation: "", cards: {} });
  const [failure, setFailure] = useState<{ quotation: string; message: string } | null>(null);
  const errorId = useId();

  const sourceProducts = (data?.products as CrossSellProduct[]) ?? [];
  const mode = (data?.displayMode as string) ?? "inline";
  const quotation = JSON.stringify([api?.currentMerchantId ?? null, api?.currentSessionId ?? null,
    sourceProducts.map(product => [product.suggestionId ?? null, product.sku ?? null, product.variantId ?? null,
      product.optionGroups ?? product.option_groups ?? null])]);
  const standaloneCards = standalone.quotation === quotation ? standalone.cards : {};
  const products = sourceProducts.map(product => ({ ...product, price: openDetail ? product.price : standaloneCards[standaloneCrossSellCardKey(product)]?.price }));
  const dismissed = dismissedQuotation === quotation;
  const pendingSku = pending?.quotation === quotation ? pending.sku : null;
  const isStale = (product: CrossSellProduct) => Boolean(api && product.suggestionId
    && staleQuotes[crossSellQuotationKey(api.currentMerchantId, api.currentSessionId, product.suggestionId)]);
  const unavailable = !openDetail && Object.values(standaloneCards).some(card => card.unavailable);
  const error = products.some(isStale) ? CROSS_SELL_REVIEW_REQUIRED_MESSAGE : failure?.quotation === quotation ? failure.message
    : unavailable ? "Alguns complementos precisam de opções ou de uma nova oferta. Abra os detalhes na loja para conferir antes de adicionar." : null;
  const disabled = (product: CrossSellProduct) => product.inStock === false || Boolean(pendingSku) || cartUpdating
    || recoveryRequired || isStale(product) || !openDetail && !standaloneCards[standaloneCrossSellCardKey(product)]?.quote;
  const label = (product: CrossSellProduct) => product.inStock === false ? "Indisponível" : openDetail ? "Adicionar"
    : standaloneCards[standaloneCrossSellCardKey(product)]?.unavailable ? "Confira na loja"
      : standaloneCards[standaloneCrossSellCardKey(product)]?.quote ? "Adicionar" : "Conferindo oferta...";
  const dismiss = () => setDismissedQuotation(quotation);

  const handleEsc = useCallback((e: KeyboardEvent) => {
    if (e.key === "Escape") setDismissedQuotation(quotation);
  }, [quotation]);

  useEffect(() => {
    if (mode !== "modal" || dismissed) return;
    document.addEventListener("keydown", handleEsc);
    return () => document.removeEventListener("keydown", handleEsc);
  }, [mode, dismissed, handleEsc]);

  useEffect(() => {
    if (openDetail || !api || dismissed) return;
    let active = true;
    const merchantId = api.currentMerchantId, sessionId = api.currentSessionId;
    const current = () => active && useCheckoutStore.getState().api === api && api.currentMerchantId === merchantId
      && api.currentSessionId === sessionId && !useCheckoutStore.getState().crossSellRecoveryRequired;
    setStandalone({ quotation, cards: Object.fromEntries(sourceProducts.map(product =>
      [standaloneCrossSellCardKey(product), standaloneCrossSellSelection(product) ? {} : { unavailable: true as const }])) });
    // Serial read-only preparation. No acceptance, retry, body price or guessed
    // option is sent. A required-option rejection remains visibly unavailable.
    void (async () => {
      for (const product of sourceProducts) {
        if (!current()) return;
        const selection = standaloneCrossSellSelection(product); if (!selection) continue;
        const quote = await useCheckoutStore.getState().prepareCrossSell(product.suggestionId!, [selection]);
        if (!current()) return;
        const price = quote ? standaloneCrossSellPrice(quote, selection) : null;
        setStandalone(state => state.quotation !== quotation ? state : { quotation, cards: { ...state.cards,
          [standaloneCrossSellCardKey(product)]: quote && price !== null ? { quote, price } : { unavailable: true } } });
      }
    })();
    return () => { active = false; };
    // quotation encodes the exact card selections. Accept-state changes MUST
    // NOT trigger an automatic re-quote/retry after a refusal or uncertain ACK.
  }, [api, openDetail, quotation, dismissed]);

  if (!data || products.length === 0 || dismissed) return null;

  const addProduct = async (product: CrossSellProduct) => {
    if (disabled(product)) return;
    if (isStale(product)) {
      setFailure({ quotation, message: CROSS_SELL_REVIEW_REQUIRED_MESSAGE });
      return;
    }
    setFailure(null);
    if (!api || !product.variantId || !product.suggestionId || !product.sku) {
      setFailure({ quotation, message: "Abra os detalhes deste complemento na loja para conferir as opções antes de adicionar." });
      return;
    }
    const merchantId = api.currentMerchantId, sessionId = api.currentSessionId!, suggestionId = product.suggestionId;
    const current = () => useCheckoutStore.getState().api === api && api.currentMerchantId === merchantId && api.currentSessionId === sessionId;
    if (!openDetail) {
      const displayed = standaloneCards[standaloneCrossSellCardKey(product)]?.quote;
      if (!displayed) return;
      setPending({ quotation, sku: product.sku });
      try {
        const result = await acceptCrossSell(suggestionId, product.sku, displayed, current);
        if (!current()) return;
        if (result.ok) setDismissedQuotation(quotation);
        else setFailure({ quotation, message: result.error ?? CROSS_SELL_UNCERTAIN_MESSAGE });
      } finally { if (current()) setPending(null); }
      return;
    }
    if (!product.productId) {
      setFailure({ quotation, message: "Abra os detalhes deste complemento na loja para conferir as opções antes de adicionar." });
      return;
    }
    openDetail({ key: JSON.stringify([merchantId, sessionId, suggestionId, product.productId]), merchantId, sessionId,
      suggestionId, productId: product.productId, initialVariantId: product.variantId, initialSku: product.sku, isCurrent: current,
      prepare: selection => current() ? useCheckoutStore.getState().prepareCrossSell(suggestionId, [{ sku: selection.sku, variant_id: selection.variantId,
        quantity: selection.quantity, selected_option_item_ids: selection.selectedOptionItemIds }]) : Promise.resolve(null),
      accept: async (expected, guard = () => true) => {
        if (!current()) return { ok: false, error: CROSS_SELL_UNCERTAIN_MESSAGE };
        const result = await acceptCrossSell(suggestionId, expected.pricing.targets[0]!.sku, expected, () => current() && guard());
        if (current() && result.ok) setDismissedQuotation(quotation);
        return result;
      } });
  };

  const addButton = (p: CrossSellProduct, i: number, compact = false) => (
    <button data-neu="choice"
      key={i}
      data-testid="cross-sell-product"
      disabled={disabled(p)}
      aria-busy={pendingSku === p.sku}
      aria-label={p.name}
      aria-describedby={error ? errorId : undefined}
      onClick={() => void addProduct(p)}
      style={{
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        width: compact ? "auto" : "100%",
        gap: compact ? "8px" : undefined,
        padding: "8px 10px",
        borderRadius: "8px",
        border: "1px solid var(--bd)",
        background: "transparent",
        color: "var(--tx)",
        cursor: disabled(p) ? "not-allowed" : "pointer",
        fontSize: "12px",
        marginBottom: compact ? 0 : "6px",
        textAlign: "left",
        flexShrink: 0,
      }}
    >
      <span>{p.name}</span>
      <span style={{ display: "inline-flex", alignItems: "center", gap: "8px", flexShrink: 0 }}>
        {p.price != null && (
          <span style={{ color: "var(--aacp-accent-text, var(--aacp-accent, #0f766e))", fontWeight: 600 }}>
            {formatCrossSellPrice(p.price)}
          </span>
        )}
        {(!compact || p.price == null) && <span style={{ color: "var(--mut)", fontSize: "11px", fontWeight: 600 }}>{label(p)}</span>}
        </span>
    </button>
  );
  const capped = !openDetail && Object.values(standaloneCards).some(card => card.quote?.pricing.notice === "discount_limit_reached");
  const limited = !openDetail && Object.values(standaloneCards).some(card => card.quote?.pricing.notice === "discount_limited");
  const errorNotice = <>
    {capped || limited ? <p role="status">{canonicalCommercialNotice(capped ? "discount_limit_reached" : "discount_limited").message}</p> : null}
    {error ? <p id={errorId} role="alert" style={{ fontSize: "12px", lineHeight: 1.4, color: "var(--tx)", margin: "8px 0 0", overflowWrap: "anywhere" }}>{error}</p> : null}
  </>;

  if (mode === "modal") {
    return createPortal(
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Complementos sugeridos"
        data-testid="cross-sell-modal"
        onClick={(e) => { if (e.target === e.currentTarget) dismiss(); }}
        style={{
          position: "fixed",
          inset: 0,
          zIndex: 9999,
          background: "rgba(0,0,0,0.55)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: "20px",
        }}
      >
        <div data-neu="surface"
          style={{
            background: "var(--card)",
            border: "1px solid var(--bd)",
            borderRadius: "14px",
            padding: "18px",
            width: "min(420px, calc(100vw - 40px))",
            maxWidth: "calc(100vw - 40px)",
            boxSizing: "border-box",
            maxHeight: "calc(100dvh - 40px)",
            overflowY: "auto",
            boxShadow: "0 20px 60px rgba(0,0,0,0.4)",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "start", marginBottom: "12px" }}>
            <div>
              <div style={{ fontSize: "11px", color: "var(--mut)", textTransform: "uppercase", letterSpacing: "0.04em" }}>Antes de pagar</div>
              <div style={{ fontSize: "15px", fontWeight: 700 }}>Você também pode gostar</div>
            </div>
            <button data-neu="icon"
              type="button"
              aria-label="Fechar sugestões"
              data-testid="cross-sell-dismiss"
              onClick={dismiss}
              style={{ background: "transparent", border: "none", color: "var(--mut)", cursor: "pointer", fontSize: "18px", lineHeight: 1 }}
            >
              ×
            </button>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
            {products.map((p, i) => addButton(p, i))}
          </div>
          {errorNotice}
          <button data-neu="control"
            type="button"
            data-testid="cross-sell-skip"
            onClick={dismiss}
            style={{ marginTop: "12px", width: "100%", padding: "10px", borderRadius: "8px", border: "1px solid var(--bd)", background: "transparent", color: "var(--mut)", cursor: "pointer", fontSize: "12px", fontWeight: 600 }}
          >
            Continuar sem adicionar →
          </button>
        </div>
      </div>,
      document.body,
    );
  }

  if (mode === "banner") {
    return (
      <div data-neu="surface"
        data-testid="cross-sell-banner"
        style={{
          position: "sticky",
          top: 0,
          zIndex: 50,
          background: "var(--card)",
          border: "1px solid var(--bd)",
          borderRadius: "10px",
          padding: "10px 12px",
          marginBottom: "8px",
          boxShadow: "0 4px 12px rgba(0,0,0,0.12)",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "8px" }}>
          <span style={{ fontSize: "12px", fontWeight: 600 }}>Você também pode gostar:</span>
          <button data-neu="icon"
            type="button"
            aria-label="Fechar sugestões"
            data-testid="cross-sell-dismiss"
            onClick={dismiss}
            style={{ background: "transparent", border: "none", color: "var(--mut)", cursor: "pointer", fontSize: "16px", lineHeight: 1 }}
          >
            ×
          </button>
        </div>
        <div style={{ display: "flex", gap: "8px", overflowX: "auto", scrollbarWidth: "none" }}>
          {products.map((p, i) => addButton(p, i, true))}
        </div>
        {errorNotice}
      </div>
    );
  }

  if (mode === "interstitial") {
    const advanceToPayment = () => {
      setDismissedQuotation(quotation);
      void sendMessage("Continuar");
    };
    return (
      <div data-neu="surface"
        data-testid="cross-sell-interstitial"
        style={{
          width: "100%",
          background: "var(--card)",
          border: "1px solid var(--bd)",
          borderRadius: "14px",
          overflow: "hidden",
          display: "flex",
          flexDirection: "column",
        }}
      >
        <style>{`.cs-scroll::-webkit-scrollbar { display: none; }`}</style>
        <div style={{ padding: "12px 14px 10px", display: "flex", alignItems: "center", gap: "9px" }}>
          <span aria-hidden style={{ flexShrink: 0, width: "28px", height: "28px", borderRadius: "8px", background: "var(--aacp-accent, #0f766e)", color: "#fff", display: "flex", alignItems: "center", justifyContent: "center" }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/></svg>
          </span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <p style={{ margin: 0, fontSize: "13.5px", fontWeight: 700, color: "var(--tx)", lineHeight: 1.3 }}>Complete seu pedido</p>
            <p style={{ margin: "1px 0 0", fontSize: "11.5px", fontWeight: 500, color: "var(--mut)", lineHeight: 1.3 }}>Aproveite e leve junto:</p>
          </div>
        </div>
        <div className="cs-scroll" style={{ display: "flex", gap: "10px", padding: "0 14px 14px", overflowX: "auto", overflowY: "hidden", WebkitOverflowScrolling: "touch", scrollSnapType: "x mandatory", scrollbarWidth: "none" }}>
          {products.map((p, i) => (
            <div data-neu="surface" key={i} style={{ minWidth: "140px", maxWidth: "140px", flexShrink: 0, scrollSnapAlign: "start", background: "var(--tile2, var(--chip, rgba(255,255,255,0.04)))", border: "1px solid var(--bd)", borderRadius: "10px", overflow: "hidden", display: "flex", flexDirection: "column" }}>
              <div style={{ width: "100%", height: "80px", background: "var(--tile1, var(--card))", display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
                {p.image ? (
                  <img src={p.image} alt={p.name} loading="lazy" style={{ maxWidth: "100%", maxHeight: "100%", objectFit: "contain" }} />
                ) : (
                  <span style={{ fontSize: "30px", fontWeight: 800, color: "var(--aacp-accent-text, var(--aacp-accent, #0f766e))", opacity: 0.22 }}>{p.name.charAt(0).toUpperCase()}</span>
                )}
              </div>
              <div style={{ padding: "10px", display: "flex", flexDirection: "column", gap: "6px", flex: 1 }}>
                <span style={{ fontSize: "12px", fontWeight: 600, color: "var(--tx)", lineHeight: 1.3, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{p.name}</span>
                {p.price != null && <span style={{ fontSize: "14px", fontWeight: 800, color: "var(--aacp-accent-text, var(--aacp-accent, #0f766e))" }}>{formatCrossSellPrice(p.price)}</span>}
                <button data-neu="control"
                  type="button"
                  data-testid="cross-sell-product"
                  disabled={disabled(p)}
                  aria-busy={pendingSku === p.sku}
                  aria-label={p.name}
                  aria-describedby={error ? errorId : undefined}
                  onClick={() => {
                    void addProduct(p);
                  }}
                  style={{ marginTop: "auto", width: "100%", padding: "9px 8px", borderRadius: "8px", border: "none", background: p.inStock === false ? "var(--bd)" : "var(--aacp-accent, #0f766e)", color: "#fff", fontSize: "12px", fontWeight: 800, cursor: disabled(p) ? "not-allowed" : "pointer", opacity: p.inStock === false || isStale(p) ? 0.5 : 1, display: "flex", alignItems: "center", justifyContent: "center", gap: "5px" }}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
                  {label(p)}
                </button>
              </div>
            </div>
          ))}
        </div>
        <div style={{ padding: "12px 14px", borderTop: "1px solid var(--bd)" }}>
          {errorNotice}
          <button data-neu="control" type="button" data-testid="cross-sell-continue" onClick={advanceToPayment} style={{ width: "100%", padding: "12px", borderRadius: "10px", border: "1px solid var(--bd)", background: "transparent", color: "var(--tx)", fontSize: "13px", fontWeight: 600, cursor: "pointer" }}>
            Continuar
          </button>
        </div>
      </div>
    );
  }

  return (
    <div data-neu="surface" data-testid="cross-sell-inline" style={{ padding: "12px", borderRadius: "10px", background: "var(--card)", border: "1px solid var(--bd)" }}>
      <div style={{ fontSize: "12px", fontWeight: 600, marginBottom: "8px" }}>Você também pode gostar:</div>
      {products.map((p, i) => addButton(p, i))}
      {errorNotice}
    </div>
  );
}

function CouponInputBlock({ data }: { data?: Record<string, unknown> }) {
  const applyCouponCode = useCheckoutStore((s) => s.applyCouponCode);
  const proceedToPayment = useCheckoutStore((s) => s.proceedToPayment);
  const cartDiscount = useCheckoutStore((s) => s.cart.discount);
  const cartTotal = useCheckoutStore((s) => s.cart.total);
  const maxDiscountPercent = useCheckoutStore((s) => s.maxDiscountPercent);
  const [code, setCode] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const advanced = useRef(false);

  const methods = data?.methods as Array<{ key: string; label: string; sub?: string }> | undefined;

  const currentDiscountPercent = cartTotal > 0 ? (cartDiscount / cartTotal) * 100 : 0;
  const atMaxDiscount = currentDiscountPercent >= maxDiscountPercent - 0.01;

  useEffect(() => {
    if (atMaxDiscount) advance();
  }, [atMaxDiscount]);

  if (atMaxDiscount || done) return null;

  function advance() {
    if (advanced.current) return;
    advanced.current = true;
    setDone(true);
    proceedToPayment(methods);
  }

  const handleApply = async () => {
    if (!code.trim() || loading) return;
    setLoading(true);
    setError(null);
    const result = await applyCouponCode(code);
    setLoading(false);
    if (result.ok) {
      advance();
    } else {
      setError(result.error || "Cupom inválido");
    }
  };

  return (
    <div data-neu="surface" style={{ padding: "12px", borderRadius: "10px", background: "var(--card)", border: "1px solid var(--bd)" }}>
      <div style={{ fontSize: "12px", fontWeight: 600, color: "var(--tx)", marginBottom: "8px" }}>Tem cupom de desconto?</div>
      <div style={{ display: "flex", gap: "6px" }}>
        <input data-neu="field"
          type="text"
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
          placeholder="Código do cupom"
          style={{
            flex: 1, minWidth: 0, padding: "8px 10px", borderRadius: "8px",
            border: "1px solid var(--bd)", background: "var(--chip)",
            color: "var(--tx)", fontSize: "12px", fontFamily: "inherit", outline: "none",
            textTransform: "uppercase", letterSpacing: "0.5px",
          }}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void handleApply(); } }}
          disabled={loading}
        />
        <button data-neu="control"
          onClick={() => void handleApply()}
          disabled={!code.trim() || loading}
          style={{
            padding: "8px 14px", borderRadius: "8px", border: "none",
            background: code.trim() ? "var(--aacp-accent, #0f766e)" : "var(--bd)",
            color: "#fff", fontSize: "12px", fontWeight: 600,
            cursor: code.trim() && !loading ? "pointer" : "not-allowed",
            flex: "none", opacity: loading ? 0.6 : 1,
          }}
        >
          {loading ? "..." : "Aplicar"}
        </button>
      </div>
      {error && <div style={{ fontSize: "11px", color: "#c92a2a", marginTop: "6px" }}>{error}</div>}
      <button data-neu="control"
        onClick={advance}
        disabled={loading}
        style={{
          marginTop: "8px", width: "100%", padding: "8px 12px", borderRadius: "8px",
          border: "1px solid var(--bd)", background: "transparent",
          color: "var(--mut)", fontSize: "12px", fontWeight: 600,
          cursor: loading ? "not-allowed" : "pointer",
        }}
      >
        Não possuo cupom
      </button>
    </div>
  );
}

function OfferCouponBlock({ data }: { data?: Record<string, unknown> }) {
  const sendMessage = useCheckoutStore((s) => s.sendMessage);
  if (!data) return null;
  const code = (data.code as string) || "";
  const description = (data.description as string) || "";

  return (
    <div data-neu="surface" style={{ padding: "12px", borderRadius: "10px", background: "var(--card)", border: "1px solid var(--aacp-accent, #0f766e)" }}>
      <div style={{ fontSize: "12px", fontWeight: 600, marginBottom: "4px", color: "var(--aacp-accent-text, var(--aacp-accent, #0f766e))" }}>Cupom disponivel</div>
      {description && <div style={{ fontSize: "12px", color: "var(--mut)", marginBottom: "6px" }}>{description}</div>}
      <button data-neu="primary"
        onClick={() => void sendMessage(`Aplicar cupom ${code}`)}
        style={{ padding: "8px 14px", borderRadius: "8px", background: "var(--aacp-accent, #0f766e)", color: "#fff", border: "none", fontSize: "12px", fontWeight: 600, cursor: "pointer" }}
      >
        Aplicar {code}
      </button>
    </div>
  );
}

function AddressConfirmationBlock({ data }: { data?: Record<string, unknown> }) {
  const sendMessage = useCheckoutStore((s) => s.sendMessage);
  if (!data) return null;
  const formatted = (data.formatted as string) || "";

  const handleYes = () => {
    void sendMessage("Sim");
  };

  const handleNo = () => {
    void sendMessage("Não");
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
      {formatted && (
        <div data-neu="surface" style={{ padding: "10px 12px", borderRadius: "8px", background: "var(--chip)", fontSize: "13px", color: "var(--tx)" }}>
          {formatted}
        </div>
      )}
      <div style={{ display: "flex", gap: "8px" }}>
        <button data-neu="primary"
          onClick={handleYes}
          style={{
            flex: 1,
            padding: "10px 12px",
            borderRadius: "8px",
            border: "none",
            background: "var(--aacp-accent, #0f766e)",
            color: "#fff",
            fontSize: "13px",
            fontWeight: 600,
            cursor: "pointer",
          }}
        >
          Sim
        </button>
        <button data-neu="control"
          onClick={handleNo}
          style={{
            flex: 1,
            padding: "10px 12px",
            borderRadius: "8px",
            border: "1px solid var(--bd)",
            background: "var(--chip)",
            color: "var(--tx)",
            fontSize: "13px",
            fontWeight: 600,
            cursor: "pointer",
          }}
        >
          Não
        </button>
      </div>
    </div>
  );
}

function FormFieldBlock({ data }: { data?: Record<string, unknown> }) {
  const sendMessage = useCheckoutStore((s) => s.sendMessage);
  const completeFormField = useCheckoutStore((s) => s.completeFormField);
  const [value, setValue] = useState("");
  if (!data) return null;
  const field = typeof data.field === "string" ? data.field : "";
  const label = (data.label as string) || (data.field as string) || "";
  const placeholder = (data.placeholder as string) || "";
  const isCep = field === "cep";
  const normalizedValue = isCep ? value.replace(/\D/g, "") : value.trim();
  const canSubmit = isCep ? normalizedValue.length === 8 : normalizedValue.length > 0;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (canSubmit) {
      completeFormField(field);
      void sendMessage(normalizedValue);
      setValue("");
    }
  };

  const updateValue = (next: string) => {
    if (!isCep) {
      setValue(next);
      return;
    }
    const digits = next.replace(/\D/g, "").slice(0, 8);
    setValue(digits.length > 5 ? `${digits.slice(0, 5)}-${digits.slice(5)}` : digits);
  };

  return (
    <form data-neu="inset" data-aacp-inline-field={field || "text"} onSubmit={handleSubmit}
      style={{ position: "relative", display: "flex", alignItems: "center", gap: "9px", padding: "9px 9px 9px 15px", background: "var(--aacp-inset-bg, var(--chip))", border: "1px solid var(--bd)", borderRadius: "14px", transition: "border-color 0.2s ease, box-shadow 0.2s ease" }}
    >
      <PerimeterBorder radius="14px" variant="input" />
      <label style={{ position: "absolute", width: 1, height: 1, padding: 0, margin: -1, overflow: "hidden", clip: "rect(0, 0, 0, 0)", whiteSpace: "nowrap", border: 0 }}>
        {label}
      </label>
      <input data-neu="field"
        type="text"
        value={value}
        onChange={(e) => updateValue(e.target.value)}
        placeholder={placeholder}
        inputMode={isCep ? "numeric" : undefined}
        autoComplete={isCep ? "postal-code" : "off"}
        maxLength={isCep ? 9 : undefined}
        aria-label={label}
        style={{ flex: 1, minWidth: 0, background: "transparent", border: "none", outline: "none", color: "var(--tx)", fontSize: "13px", padding: 0, fontFamily: "inherit" }}
      />
      <button data-neu="send"
        type="submit"
        disabled={!canSubmit}
        aria-label={label ? `Enviar ${label}` : "Enviar"}
        style={{ width: "36px", height: "36px", borderRadius: "10px", border: "none", cursor: canSubmit ? "pointer" : "not-allowed", background: canSubmit ? "var(--aacp-accent, #0f766e)" : "var(--bd)", color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", flex: "none", padding: 0 }}
      >
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
      </button>
    </form>
  );
}

function LeadCaptureBlock() {
  const buyer = useCheckoutStore((s) => s.buyer);
  const requiresCpf = useCheckoutStore((s) => paymentRequiresCpf(s.pendingPayment?.method, s.merchantPaymentConfig.paymentMethods?.providers));
  const registerLead = useCheckoutStore((s) => s.registerLead);
  const [values, setValues] = useState({
    name: buyer.name ?? "",
    email: buyer.email ?? "",
    phone: buyer.phone ?? "",
    cpf: buyer.cpf ?? "",
  });
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const updateValue = (field: keyof typeof values, value: string) => {
    setValues((current) => ({ ...current, [field]: value }));
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const emailIsValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email.trim());
    const phoneDigits = values.phone.replace(/\D/g, "");
    const cpfDigits = values.cpf.replace(/\D/g, "");
    if (values.name.trim().length < 3 || !emailIsValid || phoneDigits.length < 10 || (requiresCpf || cpfDigits) && !isValidCpf(cpfDigits)) {
      setError(requiresCpf ? "Confira nome, e-mail, telefone e CPF." : "Confira nome, e-mail e telefone.");
      return;
    }

    setSaving(true);
    setError("");
    const result = await registerLead(values);
    setSaving(false);
    if (!result.ok) setError(result.error ?? "Não foi possível salvar seus dados.");
  };

  return (
    <form data-testid="lead-capture" onSubmit={(event) => void handleSubmit(event)} style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
      <p style={{ fontSize: "12px", color: "var(--mut)", margin: 0, lineHeight: 1.45 }}>
        Seus dados identificam o pedido e registram seu atendimento.
      </p>
      <LeadInput label="Nome completo" value={values.name} onChange={(value) => updateValue("name", value)} autoComplete="name" />
      <LeadInput label="E-mail" type="email" value={values.email} onChange={(value) => updateValue("email", value)} autoComplete="email" />
      <LeadInput label="Telefone com DDD" type="tel" value={values.phone} onChange={(value) => updateValue("phone", value)} autoComplete="tel" inputMode="tel" />
      {requiresCpf && <LeadInput label="CPF" value={values.cpf} onChange={(value) => updateValue("cpf", value)} autoComplete="off" inputMode="numeric" />}
      {error && <p role="alert" style={{ fontSize: "12px", color: "#c92a2a", margin: 0 }}>{error}</p>}
      <button data-neu="primary" type="submit" disabled={saving} style={{ padding: "10px 12px", borderRadius: "8px", background: "var(--aacp-accent, #0f766e)", color: "#fff", border: "none", fontSize: "13px", fontWeight: 700, cursor: saving ? "wait" : "pointer", opacity: saving ? 0.7 : 1 }}>
        {saving ? "Salvando..." : "Continuar para pagamento"}
      </button>
    </form>
  );
}

function LeadInput({
  label,
  value,
  onChange,
  type = "text",
  autoComplete,
  inputMode,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: "text" | "email" | "tel";
  autoComplete: string;
  inputMode?: "numeric" | "tel";
}) {
  return (
    <label style={{ display: "flex", flexDirection: "column", gap: "4px", fontSize: "12px", fontWeight: 600, color: "var(--tx)" }}>
      {label}
      <input data-neu="field" type={type} value={value} onChange={(event) => onChange(event.target.value)} autoComplete={autoComplete} inputMode={inputMode} required style={{ padding: "8px 10px", borderRadius: "8px", border: "1px solid var(--bd)", background: "var(--chip)", color: "var(--tx)", fontSize: "13px", fontFamily: "inherit" }} />
    </label>
  );
}

function isValidCpf(value: string): boolean {
  if (!/^\d{11}$/.test(value) || /^(\d)\1{10}$/.test(value)) return false;
  const digit = (length: number) => {
    const sum = value.slice(0, length).split("").reduce((total, current, index) => total + Number(current) * (length + 1 - index), 0);
    const remainder = (sum * 10) % 11;
    return remainder === 10 ? 0 : remainder;
  };
  return digit(9) === Number(value[9]) && digit(10) === Number(value[10]);
}

function CryptoPaymentBlock({ data }: { data?: Record<string, unknown> }) {
  const pollPayment = useCheckoutStore((s) => s.pollPayment);
  const api = useCheckoutStore((s) => s.api);

  type CryptoStep = "idle" | "connected" | "sending" | "confirming" | "error";
  type CryptoTransfer = {
    destination: string;
    amountAtomic: string;
    amountDisplay: string;
  };
  const [step, setStep] = useState<CryptoStep>("idle");
  const [wallet, setWallet] = useState<string>("");
  const [error, setError] = useState<string>("");
  const [rpcHelp, setRpcHelp] = useState<boolean>(false);
  const [submittedTxHashes, setSubmittedTxHashes] = useState<string[]>([]);
  const [partialSubmission, setPartialSubmission] = useState(false);

  useEffect(() => { pollPayment(); }, [pollPayment]);

  if (!data) return null;

  const intentId = String(data.intent_id || "");
  const chainLabel = String(data.crypto_chain_label || "Polygon");
  const network = String(data.crypto_network || "testnet");
  const tokenSymbol = String(data.crypto_token_symbol || "USDC");
  const amountDisplay = String(data.crypto_amount_display || "?.?? USDC");
  const amountAtomic = String(data.crypto_amount_atomic || "0");
  const destination = String(data.crypto_destination_address || "");
  const tokenAddress = String(data.crypto_token_address || "");
  const chainId = Number(data.crypto_chain_id || 80002);
  const rpcUrl = String(data.crypto_rpc_url || "");
  const blockExplorerUrl = String(data.crypto_block_explorer_url || "");
  const cryptoNativeCurrency = data.crypto_native_currency as { name: string; symbol: string; decimals: number } | undefined;
  const quotedTransfers = Array.isArray(data.crypto_transfers) ? data.crypto_transfers : [];
  const transfers: CryptoTransfer[] = quotedTransfers.length
    ? quotedTransfers.map((transfer) => {
      const raw = transfer as Record<string, unknown>;
      return {
        destination: String(raw.destination_address || ""),
        amountAtomic: String(raw.amount_atomic || ""),
        amountDisplay: String(raw.amount_display || ""),
      };
    })
    : [{ destination, amountAtomic, amountDisplay }];
  const transfersValid = transfers.length > 0 && transfers.every((transfer) => (
    /^0x[a-fA-F0-9]{40}$/.test(transfer.destination) &&
    /^\d+$/.test(transfer.amountAtomic) &&
    BigInt(transfer.amountAtomic) > 0n
  ));
  const requiredAtomic = transfersValid
    ? transfers.reduce((total, transfer) => total + BigInt(transfer.amountAtomic), 0n)
    : 0n;

  const chainIdHex = "0x" + chainId.toString(16);

  function encodeTransferData(to: string, value: string): string {
    const selector = "0xa9059cbb";
    const addrPadded = to.toLowerCase().replace("0x", "").padStart(64, "0");
    const valHex = BigInt(value).toString(16).padStart(64, "0");
    return selector + addrPadded + valHex;
  }

  async function alchemyRpc(method: string, params: unknown[]): Promise<string | null> {
    if (!rpcUrl) return null;
    try {
      const res = await fetch(rpcUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      });
      const json = await res.json();
      return typeof json?.result === "string" ? json.result : null;
    } catch {
      return null;
    }
  }

  async function checkBalances(): Promise<string | null> {
    const balanceOfData = "0x70a08231" + wallet.toLowerCase().replace("0x", "").padStart(64, "0");
    const [tokenBalHex, nativeBalHex] = await Promise.all([
      alchemyRpc("eth_call", [{ to: tokenAddress, data: balanceOfData }, "latest"]),
      alchemyRpc("eth_getBalance", [wallet, "latest"]),
    ]);
    if (tokenBalHex === null && nativeBalHex === null) return null;
    const tokenBal = BigInt(tokenBalHex || "0x0");
    const nativeBal = BigInt(nativeBalHex || "0x0");
    const required = requiredAtomic;
    if (tokenBalHex !== null && tokenBal < required) {
      return `Saldo de ${tokenSymbol} insuficiente. Você precisa de ${amountDisplay}.`;
    }
    if (nativeBalHex !== null && nativeBal === 0n) {
      const gasSymbol = cryptoNativeCurrency?.symbol || "ETH";
      return `Sem ${gasSymbol} para taxa de rede (gas). Adicione ${gasSymbol} via faucet e tente novamente.`;
    }
    return null;
  }

  const handleConnect = async () => {
    const eth = (window as any).ethereum;
    if (!eth) {
      setError("no_metamask");
      return;
    }
    try {
      const accounts: string[] = await eth.request({ method: "eth_requestAccounts" });
      if (accounts[0]) {
        setWallet(accounts[0]);
        setStep("connected");
        setError("");
      }
    } catch {
      setError("Conexão rejeitada");
    }
  };

  async function confirmSubmittedTransfers(txHashes: string[]) {
    if (!api || !api.currentSessionId) throw new Error("checkout_session_not_started");
    if (!intentId || txHashes.length !== transfers.length) throw new Error("crypto_transfers_incomplete");
    const result = await confirmCryptoPayment(api, {
      paymentIntentId: intentId,
      sessionId: api.currentSessionId,
      txHash: txHashes[0]!,
      txHashes,
      walletAddress: wallet,
    });
    if (!result.ok) throw new Error(`crypto_confirm_failed: ${result.status}`);
    pollPayment();
  }

  const handleVerifySubmitted = async () => {
    if (submittedTxHashes.length !== transfers.length) return;
    setStep("confirming");
    setError("");
    try {
      await confirmSubmittedTransfers(submittedTxHashes);
    } catch {
      setError("As transferências já foram enviadas. Aguarde a rede e use Verificar pagamento; não pague novamente.");
      setStep("connected");
    }
  };

  const switchOrAddChain = async (eth: any) => {
    const nativeCur = cryptoNativeCurrency || { name: "ETH", symbol: "ETH", decimals: 18 };
    const chainParams = {
      chainId: chainIdHex,
      chainName: `${chainLabel} ${network}`,
      nativeCurrency: nativeCur,
      rpcUrls: [rpcUrl || `https://sepolia.base.org`],
      blockExplorerUrls: [blockExplorerUrl || `https://sepolia.basescan.org`],
    };
    const isRateLimitOrRpc = (err: any) => {
      const msg = String(err?.message || "").toLowerCase();
      return msg.includes("rate limit") || msg.includes("429") || msg.includes("getblockbynumber") || msg.includes("timeout");
    };
    try {
      await eth.request({ method: "wallet_addEthereumChain", params: [chainParams] });
    } catch (addErr: any) {
      if (addErr?.code === 4001) throw addErr;
      if (isRateLimitOrRpc(addErr)) return;
      try {
        await eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId: chainIdHex }] });
      } catch (switchErr: any) {
        if (switchErr?.code === 4001) throw switchErr;
        if (switchErr?.code === 4902) {
          await eth.request({ method: "wallet_addEthereumChain", params: [chainParams] });
        } else if (isRateLimitOrRpc(switchErr)) {
          return;
        } else {
          throw switchErr;
        }
      }
    }
  };

  const handlePay = async () => {
    const eth = (window as any).ethereum;
    if (!eth || !wallet || !transfersValid || partialSubmission || submittedTxHashes.length) return;
    setStep("sending");
    setError("");
    setRpcHelp(false);
    const txHashes: string[] = [];
    let allTransfersSubmitted = false;
    try {
      const currentChainId: string = await eth.request({ method: "eth_chainId" });
      console.log("[CRYPTO-PAY] chainId current=%s target=%s rpcUrl=%s", currentChainId, chainIdHex, rpcUrl);
      if (currentChainId.toLowerCase() !== chainIdHex.toLowerCase()) {
        console.log("[CRYPTO-PAY] switching chain...");
        await switchOrAddChain(eth);
      }

      const balanceError = await checkBalances();
      console.log("[CRYPTO-PAY] balance check:", balanceError ?? "OK");
      if (balanceError) {
        setError(balanceError);
        setStep("connected");
        return;
      }

      if (!transfersValid) {
        setError("Valor do pagamento inválido. Recarregue e tente novamente.");
        setStep("connected");
        return;
      }

      const gasPrice = await alchemyRpc("eth_gasPrice", []);
      for (const transfer of transfers) {
        const calldata = encodeTransferData(transfer.destination, transfer.amountAtomic);
        const txParams: Record<string, string> = {
          from: wallet,
          to: tokenAddress,
          data: calldata,
          gas: "0x186A0",
        };
        if (gasPrice) txParams.gasPrice = gasPrice;
        // Leave nonce assignment to the wallet. Reusing a pending nonce for
        // the platform split would replace the merchant transfer.
        const txHash: string = await eth.request({
          method: "eth_sendTransaction",
          params: [txParams],
        });
        txHashes.push(txHash);
        setSubmittedTxHashes([...txHashes]);
      }
      allTransfersSubmitted = true;

      setStep("confirming");
      await confirmSubmittedTransfers(txHashes);
    } catch (e: any) {
      console.error("[CRYPTO-PAY] ERROR:", e?.code, e?.message, e);
      if (txHashes.length && !allTransfersSubmitted) {
        setPartialSubmission(true);
        setError("Uma transferência já foi enviada, mas o pagamento não foi concluído. Não pague novamente; contate o suporte com o hash da transação.");
        setStep("error");
        return;
      }
      if (allTransfersSubmitted) {
        setError("As transferências já foram enviadas. Aguarde a rede e use Verificar pagamento; não pague novamente.");
        setStep("connected");
        return;
      }
      if (e?.code === 4001) {
        setError("Transação cancelada");
        setStep("connected");
      } else {
        const msg = String(e?.message || "").toLowerCase();
        if (msg.includes("rate limit") || msg.includes("getblockbynumber") || msg.includes("sendrawtransaction")) {
          setRpcHelp(true);
          setError("O RPC da sua carteira está sobrecarregado. Atualize o endereço RPC da rede (instruções abaixo) e tente novamente.");
        } else if (msg.includes("insufficient funds") || msg.includes("client error") || msg.includes("http")) {
          const gasSymbol = cryptoNativeCurrency?.symbol || "ETH";
          setError(`Falha ao enviar. Verifique se tem ${tokenSymbol} suficiente e ${gasSymbol} para gas.`);
        } else {
          setError(e?.message || "Erro ao enviar transação");
        }
        setStep("connected");
      }
    }
  };

  const btnBase: React.CSSProperties = {
    padding: "8px 14px", borderRadius: "8px", background: "var(--aacp-accent, #0f766e)",
    color: "#fff", border: "none", fontSize: "13px", fontWeight: 600,
    fontFamily: "var(--aacp-font, inherit)", cursor: "pointer", width: "100%",
  };

  if (error === "no_metamask") {
    return (
      <div data-neu="surface" style={{ padding: "12px", borderRadius: "10px", background: "var(--card)", border: "1px solid var(--bd)" }}>
        <p style={{ fontSize: "12px", color: "var(--mut)", margin: "0 0 8px" }}>Instale MetaMask para pagar com crypto</p>
        <a href="https://metamask.io/download/" target="_blank" rel="noopener noreferrer"
          style={{ fontSize: "12px", color: "var(--aacp-accent-text, var(--aacp-accent, #0f766e))", textDecoration: "underline" }}>
          Baixar MetaMask
        </a>
      </div>
    );
  }

  return (
    <div data-neu="surface" style={{ padding: "12px", borderRadius: "10px", background: "var(--card)", border: "1px solid var(--bd)" }}>
      <div style={{ fontSize: "13px", fontWeight: 600, marginBottom: "4px" }}>
        Pague com {tokenSymbol} ({chainLabel} {network !== "mainnet" ? network : ""})
      </div>
      <p style={{ fontSize: "12px", color: "var(--mut)", margin: "0 0 10px", lineHeight: 1.4 }}>
        <strong>{amountDisplay}</strong>
      </p>
      {transfers.length > 1 && (
        <p style={{ fontSize: "11px", color: "var(--mut)", margin: "0 0 10px", lineHeight: 1.4 }}>
          Sua carteira solicitará {transfers.length} confirmações para concluir este pagamento.
        </p>
      )}
      {!transfersValid && (
        <div style={{ padding: "6px 10px", borderRadius: "6px", background: "#fee", color: "#c92a2a", fontSize: "12px", marginBottom: "8px" }}>
          A cotação cripto está incompleta. Gere um novo pagamento antes de transferir.
        </div>
      )}

      {step === "idle" && transfersValid && (
        <button data-neu="primary" onClick={handleConnect} style={btnBase}>Conectar carteira</button>
      )}

      {step === "connected" && (
        <>
          <div style={{ fontSize: "11px", color: "var(--mut)", marginBottom: "8px", wordBreak: "break-all" }}>
            Carteira: {wallet.slice(0, 6)}...{wallet.slice(-4)}
          </div>
          {partialSubmission ? (
            <div style={{ padding: "6px 10px", borderRadius: "6px", background: "#fff4e5", color: "#8a4b08", fontSize: "12px" }}>
              Há uma transferência parcial. Não envie novos valores; contate o suporte com o hash da transação.
            </div>
          ) : submittedTxHashes.length ? (
            <button data-neu="primary" onClick={handleVerifySubmitted} style={btnBase}>Verificar pagamento</button>
          ) : (
            <button data-neu="primary" onClick={handlePay} style={btnBase}>Pagar {amountDisplay}</button>
          )}
        </>
      )}

      {step === "sending" && (
        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "8px", padding: "8px 0" }}>
          <PulseAgentOrb placement="chatLoading" active />
          <p style={{ fontSize: "12px", color: "var(--mut)", margin: 0 }}>Confirme no MetaMask...</p>
        </div>
      )}

      {step === "confirming" && (
        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "8px", padding: "8px 0" }}>
          <PulseAgentOrb placement="chatLoading" active />
          <p style={{ fontSize: "12px", color: "var(--mut)", margin: 0 }}>Transação enviada! Verificando on-chain...</p>
        </div>
      )}

      {error && error !== "no_metamask" && (
        <div style={{ padding: "6px 10px", borderRadius: "6px", background: "#fee", color: "#c92a2a", fontSize: "12px", marginTop: "8px" }}>
          {error}
        </div>
      )}
      {rpcHelp && rpcUrl && (
        <div data-neu="surface" style={{ padding: "10px 12px", borderRadius: "8px", background: "var(--chip)", border: "1px solid var(--bd)", fontSize: "12px", color: "var(--tx)", marginTop: "8px", lineHeight: 1.5 }}>
          <div style={{ fontWeight: 600, marginBottom: "6px" }}>Como corrigir (1 min):</div>
          <ol style={{ margin: "0 0 8px", paddingLeft: "18px" }}>
            <li>Abra o MetaMask → Configurações → Redes → {chainLabel} {network}</li>
            <li>Substitua a URL do RPC pela abaixo e salve</li>
            <li>Volte aqui e toque em Pagar novamente</li>
          </ol>
          <div style={{ display: "flex", gap: "6px", alignItems: "center" }}>
            <code style={{ flex: 1, minWidth: 0, background: "var(--card)", padding: "6px 8px", borderRadius: "6px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: "11px" }}>
              {rpcUrl}
            </code>
            <button data-neu="primary"
              onClick={() => { void navigator.clipboard?.writeText(rpcUrl); }}
              style={{ padding: "6px 10px", borderRadius: "6px", border: "none", background: "var(--aacp-accent, #0f766e)", color: "#fff", fontSize: "11px", fontWeight: 600, cursor: "pointer", flex: "none" }}
            >
              Copiar
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function CryptoChainSelectBlock({ data }: { data?: Record<string, unknown> }) {
  const selectCryptoChain = useCheckoutStore((s) => s.selectCryptoChain);
  const [pending, setPending] = useState<string | null>(null);
  const rawChains = (data?.chains as string[] | undefined) ?? ["polygon", "base"];
  const labels: Record<string, string> = { polygon: "Polygon", base: "Base" };
  const chains = rawChains.filter((c): c is "polygon" | "base" => c === "polygon" || c === "base");

  const handleSelect = (chain: "polygon" | "base") => {
    if (pending) return;
    setPending(chain);
    void selectCryptoChain(chain);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
      <div style={{ fontSize: "12px", fontWeight: 600, color: "var(--tx)" }}>Rede:</div>
      {chains.map((chain) => (
        <button data-neu="control"
          key={chain}
          onClick={() => handleSelect(chain)}
          disabled={!!pending}
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "10px 12px",
            borderRadius: "10px",
            border: "1px solid var(--bd)",
            background: "var(--chip)",
            color: "var(--tx)",
            cursor: pending ? "default" : "pointer",
            textAlign: "left",
            fontSize: "13px",
            opacity: pending && pending !== chain ? 0.5 : 1,
          }}
          onMouseEnter={(e) => {
            if (!pending) e.currentTarget.style.borderColor = "var(--aacp-accent)";
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.borderColor = "var(--bd)";
          }}
        >
          <span style={{ fontWeight: 600 }}>{labels[chain] ?? chain}</span>
          <span
            style={{
              fontSize: "10px",
              fontWeight: 700,
              padding: "2px 6px",
              borderRadius: "6px",
              background: "var(--aacp-accent)",
              color: "#fff",
            }}
          >
            USDC
          </span>
        </button>
      ))}
    </div>
  );
}

export function BlockRenderer({ block }: { block: ChatBlock }) {
  const conversionActive = useCheckoutStore((s) => s.conversionActive);
  if (conversionActive && (block.type === "cross_sell" || block.type === "offer_coupon")) return null;
  switch (block.type) {
    case "service_booking":
      return <CheckoutServiceBookingBlock data={block.data} />;
    case "checkout_price_review":
      return <CheckoutPriceReviewBlock fingerprint={block.data?.fingerprint} />;
    case "text":
    case "message":
      return <p style={{ fontSize: "14px", lineHeight: 1.5, color: "var(--tx)", margin: 0, wordBreak: "break-word" }}>{String(block.data?.content || block.text || "")}</p>;
    case "cart_summary":
      return <CartSummaryBlock data={block.data} />;
    case "address_confirmation":
      return <AddressConfirmationBlock data={block.data} />;
    case "shipping_options":
      return <ShippingOptionsBlock options={block.data?.options} selectionMode={block.data?.selection_mode} />;
    case "coupon_input":
      return <CouponInputBlock data={block.data} />;
    case "payment_methods":
      return <PaymentMethodsBlock methods={block.data?.methods} />;
    case "pix_payment":
      return <PixPaymentBlock key={String(block.data?.intent_id)} data={block.data} />;
    case "hosted_card_payment":
      return <BoletoPaymentBlock data={{ ...block.data, hosted_card: true }} />;
    case "boleto_payment":
      return <BoletoPaymentBlock data={block.data} />;
    case "crypto_chain_select":
      return <CryptoChainSelectBlock data={block.data} />;
    case "crypto_payment":
      return <CryptoPaymentBlock data={block.data} />;
    case "stripe_card":
      return <StripeCardBlock data={block.data} />;
    case "order_confirmation":
      return <OrderConfirmationBlock data={block.data} />;
    case "order_summary":
      return <CartSummaryBlock data={block.data} />;
    case "cross_sell":
      return <CrossSellBlock data={block.data} />;
    case "offer_coupon":
      return <OfferCouponBlock data={block.data} />;
    case "form_field":
      return <FormFieldBlock data={block.data} />;
    case "lead_capture":
      return <LeadCaptureBlock />;
    default:
      if (block.text) return <p style={{ fontSize: "14px", lineHeight: 1.5, color: "var(--tx)", margin: 0, wordBreak: "break-word" }}>{block.text}</p>;
      if (block.data?.text || block.data?.content) return <p style={{ fontSize: "14px", lineHeight: 1.5, color: "var(--tx)", margin: 0, wordBreak: "break-word" }}>{String(block.data.text || block.data.content)}</p>;
      return null;
  }
}
