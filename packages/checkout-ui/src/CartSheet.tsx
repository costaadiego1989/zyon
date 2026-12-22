import React, { useEffect, useState } from "react";
import type { CartSheetProps } from "./types";
import { parseCommercialNotices, commercialNoticeLabel } from "./commercial-notices";
import { cartItemSelection, cartItemLineKey, cartItemDisplayName } from "./cart-line-selection";

function formatPrice(value: number): string {
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(value);
}

export type CartSheetPosition = "bottom" | "right";

function CartProductImage({ src, name }: { src?: string; name: string }) {
  const imageSrc = src?.trim();
  const [failedImage, setFailedImage] = useState<string>();
  const hasImage = Boolean(imageSrc && imageSrc !== failedImage);
  return <div role="img" aria-label={hasImage ? name : `Imagem indisponível: ${name}`} style={{ width: "62px", height: "62px", boxSizing: "border-box", borderRadius: "10px", flexShrink: 0, overflow: "hidden", background: "var(--aacp-surface-2)", border: "1px solid var(--aacp-line)", display: "grid", placeItems: "center", color: "var(--aacp-muted)" }}>
    {hasImage ? <img src={imageSrc} alt="" onError={() => setFailedImage(imageSrc)} style={{ width: "100%", height: "100%", objectFit: "contain", background: "#fff", display: "block" }} /> : (
      <svg data-cart-image-placeholder width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <line x1="16.5" y1="9.4" x2="7.5" y2="4.21" />
        <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
        <polyline points="3.27 6.96 12 12.01 20.73 6.96" /><line x1="12" y1="22.08" x2="12" y2="12" />
      </svg>
    )}
  </div>;
}

export function CartSheet({ open, cart, updating = false, error, assistance, mode = "checkout", onClose, onCheckout, onBudgetSubmit, onUpdateQty, onRemoveItem, onViewCart, position = "bottom" }: CartSheetProps & { onViewCart?: () => void; position?: CartSheetPosition; onBudgetSubmit?: (data: { customerName: string; customerEmail: string; customerPhone: string; note?: string }) => void }) {
  const [showBudgetForm, setShowBudgetForm] = useState(false);
  const [budgetName, setBudgetName] = useState("");
  const [budgetEmail, setBudgetEmail] = useState("");
  const [budgetPhone, setBudgetPhone] = useState("");
  const [budgetNote, setBudgetNote] = useState("");
  const [budgetSent, setBudgetSent] = useState(false);
  const [budgetSending, setBudgetSending] = useState(false);

  const [budgetError, setBudgetError] = useState<string | null>(null);
  useEffect(() => {
    if (!open && !budgetSending) {
      setBudgetSent(false);
      setShowBudgetForm(false);
      setBudgetError(null);
    }
  }, [open, budgetSending]);

  if (!open) return null;

  const isBottom = position === "bottom";
  const commercialNotices = parseCommercialNotices(cart.commercialNotices);

  return (
    <>
      <style>{`
        @keyframes ckui-sheet-up { from { transform: translateY(100%); } to { transform: translateY(0); } }
        @keyframes ckui-drawer-right { from { transform: translateX(100%); } to { transform: translateX(0); } }
        @keyframes ckui-scrim-in { from { opacity: 0; } to { opacity: 1; } }
        .ckui-total-row {
          display: flex;
          flex-wrap: wrap;
          align-items: baseline;
          justify-content: space-between;
          gap: 4px 12px;
          font-size: 13px;
          color: var(--aacp-muted);
        }
        .ckui-cart-line {
          display: grid;
          grid-template-columns: 62px minmax(0, 1fr);
          gap: 10px 14px;
          align-items: center;
          padding: 16px 0;
          color: var(--aacp-fg);
          font-variant-numeric: tabular-nums;
        }
        .ckui-cart-line + .ckui-cart-line { border-top: 1px solid var(--aacp-line, #8884); }
        .ckui-line-actions {
          grid-column: 1 / -1;
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
        }
        .ckui-quantity { width: 40px; height: 40px; flex-shrink: 0; touch-action: manipulation; }
        .ckui-quantity:disabled { opacity: .45; cursor: wait !important; }
      `}</style>

      {/* Scrim */}
      <div
        onClick={budgetSending ? undefined : onClose}
        role="presentation"
        style={{
          position: "absolute",
          inset: 0,
          background: "rgba(0, 0, 0, 0.45)",
          zIndex: 95,
          animation: "ckui-scrim-in 0.2s ease both",
        }}
      />

      {/* Sheet / Drawer */}
      <div data-neu="overlay"
        role="dialog"
        aria-label="Carrinho"
        aria-busy={updating || budgetSending}
        style={{
          position: "absolute",
          ...(isBottom
            ? { bottom: 0, left: 0, right: 0, maxHeight: "70vh", borderRadius: "20px 20px 0 0" }
            : { top: 0, right: 0, bottom: 0, width: "min(380px, 100%)" }),
          zIndex: 96,
          background: "var(--aacp-surface, #0f0f16)",
          borderLeft: isBottom ? undefined : "1px solid var(--aacp-line, rgba(255,255,255,0.1))",
          borderTop: isBottom ? "1px solid var(--aacp-line, rgba(255,255,255,0.1))" : undefined,
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
          animation: `${isBottom ? "ckui-sheet-up" : "ckui-drawer-right"} 0.28s cubic-bezier(0.22, 1, 0.36, 1) both`,
          boxShadow: "0 -8px 40px rgba(0,0,0,0.3)",
        }}
      >
        {/* Drag handle (bottom sheet only) */}
        {isBottom && (
          <div style={{ padding: "10px 0 4px", display: "flex", justifyContent: "center", cursor: "grab", touchAction: "none" }}>
            <div style={{ width: "38px", height: "4px", borderRadius: "4px", background: "var(--aacp-muted, #8b8b95)", opacity: 0.4 }} />
          </div>
        )}

        {/* Header — cart icon + badge + total + close */}
        <div style={{ padding: "12px 18px 14px", display: "flex", alignItems: "center", gap: "11px" }}>
          <span style={{ position: "relative", width: "34px", height: "34px", borderRadius: "10px", background: "color-mix(in srgb, var(--aacp-accent, #0f766e) 12%, transparent)", border: "1px solid var(--aacp-line, rgba(255,255,255,0.1))", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--aacp-accent, #0f766e)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M6 6h15l-1.5 9h-12z" />
              <path d="M6 6L5 3H2" />
              <circle cx="9" cy="20" r="1.4" />
              <circle cx="18" cy="20" r="1.4" />
            </svg>
            {cart.itemCount > 0 && (
              <span style={{ position: "absolute", top: "-4px", right: "-4px", minWidth: "16px", height: "16px", borderRadius: "8px", background: "var(--aacp-accent, #0f766e)", color: "#fff", fontSize: "9px", fontWeight: 700, display: "flex", alignItems: "center", justifyContent: "center", padding: "0 4px" }}>
                {cart.itemCount}
              </span>
            )}
          </span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <span style={{ fontSize: "18px", fontWeight: 700, color: "var(--aacp-fg, #f5f5f7)" }}>Carrinho</span>
            </div>
            <div style={{ fontSize: "13px", color: "var(--aacp-muted, #8b8b95)", marginTop: "2px" }}>
              {cart.itemCount} {cart.itemCount === 1 ? "item" : "itens"}
            </div>
          </div>
          <button data-neu="icon"
            type="button"
            onClick={budgetSending ? undefined : onClose}
            aria-label="Fechar carrinho"
            style={{ width: "40px", height: "40px", borderRadius: "50%", border: "1px solid var(--aacp-line, rgba(255,255,255,0.1))", background: "transparent", color: "var(--aacp-muted)", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", padding: 0, flexShrink: 0 }}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        {/* Items list */}
        <div style={{ flex: 1, overflowY: "auto", padding: "4px 18px 20px" }}>
          {updating && <p role="status" style={{ color: "var(--aacp-muted)", fontSize: 13 }}>Atualizando carrinho…</p>}
          {error && <p role="alert" style={{ color: "var(--aacp-fg)", fontSize: 13, padding: 12, border: "1px solid var(--aacp-line)", borderRadius: 8 }}>{error}</p>}
          {cart.items.length === 0 ? (
            <div style={{ textAlign: "center", padding: "40px 10px", color: "var(--aacp-muted)" }}>
              <div style={{ fontSize: "13px", fontWeight: 600, color: "var(--aacp-fg)" }}>Carrinho vazio</div>
              <div style={{ fontSize: "11.5px", marginTop: "4px" }}>Use a busca para escolher um produto.</div>
            </div>
          ) : (
            <>
              {cart.items.map((item) => (
                <div
                  key={cartItemLineKey(item)}
                  className="ckui-cart-line"
                >
                  <CartProductImage src={item.image} name={item.productName} />

                  {/* Product details */}
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div title={cartItemDisplayName(item)} style={{ fontSize: "15px", fontWeight: 600, lineHeight: 1.35, overflowWrap: "anywhere" }}>
                      {cartItemDisplayName(item)}
                    </div>
                    <div style={{ fontSize: "13px", color: "var(--aacp-muted)", marginTop: "4px" }}>
                      {formatPrice(item.price)} un.
                    </div>
                  </div>

                  {/* Qty controls */}
                  <div className="ckui-line-actions">
                    <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                      <button data-neu="control"
                        type="button"
                        className="ckui-quantity"
                        disabled={updating || budgetSending}
                        aria-label={`Diminuir quantidade de ${cartItemDisplayName(item)}`}
                        onClick={() => item.quantity <= 1 ? onRemoveItem(item.variantId, cartItemSelection(item)) : onUpdateQty(item.variantId, item.quantity - 1, cartItemSelection(item))}
                        style={{ borderRadius: "7px", border: "1px solid var(--aacp-line)", background: "var(--aacp-surface-2, rgba(255,255,255,0.05))", color: "var(--aacp-fg)", fontSize: "14px", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", padding: 0 }}
                      >
                        −
                      </button>
                      <span aria-label={`Quantidade de ${cartItemDisplayName(item)}`} aria-live="polite" style={{ fontSize: "13px", fontWeight: 600, minWidth: "14px", textAlign: "center", color: "var(--aacp-fg)" }}>
                        {item.quantity}
                      </span>
                      <button data-neu="control"
                        type="button"
                        className="ckui-quantity"
                        disabled={updating || budgetSending || item.quantity >= 99}
                        aria-label={`Aumentar quantidade de ${cartItemDisplayName(item)}`}
                        onClick={() => onUpdateQty(item.variantId, item.quantity + 1, cartItemSelection(item))}
                        style={{ borderRadius: "7px", border: "1px solid var(--aacp-line)", background: "var(--aacp-surface-2, rgba(255,255,255,0.05))", color: "var(--aacp-fg)", fontSize: "14px", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", padding: 0 }}
                      >
                        +
                      </button>
                    </div>
                    <strong style={{ fontSize: 15, whiteSpace: "nowrap" }}>{formatPrice(item.subtotal)}</strong>
                  </div>
                </div>
              ))}

              {/* Summary rows */}
              {commercialNotices.length > 0 && <div data-aacp-commercial-notices role="status" aria-live="polite" style={{ color: "var(--aacp-fg)", fontSize: 13, lineHeight: 1.45, overflowWrap: "anywhere" }}>
                {commercialNotices.map((notice, index) => <p key={`${notice.code}-${index}`} data-commercial-notice-code={notice.code} style={{ margin: "8px 0" }}>
                  <strong>{commercialNoticeLabel(notice.code)}.</strong>{" "}{notice.message}
                </p>)}
              </div>}
            </>
          )}
        </div>

        {/* Footer CTAs / Success state */}
        {assistance && cart.items.length > 0 && (
          <div role="status" style={{ padding: "10px 16px", fontSize: 14, lineHeight: 1.4, color: "var(--aacp-fg)",
            background: "var(--aacp-card)", borderTop: "1px solid var(--aacp-line)", maxHeight: "20vh", overflowY: "auto", overflowWrap: "anywhere" }}>
            {assistance}
          </div>
        )}
        {cart.items.length > 0 && (
          <div style={{ padding: "0 18px 20px", display: "flex", flexDirection: "column", gap: "8px" }}>
            <div style={{ borderTop: "1px solid var(--aacp-line)", padding: "16px 0 8px", display: "grid", gap: 8, fontVariantNumeric: "tabular-nums" }}>
              {(cart.discount > 0 || cart.subtotal !== cart.total) && (
                <div className="ckui-total-row">
                  <span>Subtotal</span><span>{formatPrice(cart.subtotal)}</span>
                </div>
              )}
              {cart.discount > 0 && (
                <div className="ckui-total-row" style={{ color: "var(--aacp-success, #34d399)" }}>
                  <span>Desconto</span><span>−{formatPrice(cart.discount)}</span>
                </div>
              )}
              <div className="ckui-total-row" style={{ color: "var(--aacp-fg)", fontSize: 15 }}>
                <span>Total do carrinho</span>
                <strong style={{ fontSize: 21, letterSpacing: "-0.4px" }}>{formatPrice(cart.total)}</strong>
              </div>
            </div>
            {!budgetSent && (
              <>
                {mode === "budget" && showBudgetForm ? (
                  <div style={{ display: "flex", flexDirection: "column", gap: 10, padding: "14px 0 6px", borderTop: "1px solid var(--aacp-line, rgba(255,255,255,0.08))" }}>
                    <span style={{ fontSize: 12, fontWeight: 600, color: "var(--aacp-fg)" }}>Seus dados para contato</span>
                    {budgetError && <p role="alert" style={{ color: "var(--aacp-warning)", margin: 0 }}>{budgetError}</p>}
                    <input data-neu="field" type="text" aria-label="Nome completo" autoComplete="name" maxLength={200} disabled={budgetSending} placeholder="Nome completo" value={budgetName} onChange={(e) => setBudgetName(e.target.value)} style={{ padding: "10px 12px", borderRadius: 8, border: "1px solid var(--aacp-line)", background: "var(--aacp-bg, #08080c)", color: "var(--aacp-fg)", fontSize: 13, fontFamily: "inherit" }} />
                    <input data-neu="field" type="email" aria-label="Email" autoComplete="email" maxLength={254} disabled={budgetSending} placeholder="Email" value={budgetEmail} onChange={(e) => setBudgetEmail(e.target.value)} style={{ padding: "10px 12px", borderRadius: 8, border: "1px solid var(--aacp-line)", background: "var(--aacp-bg, #08080c)", color: "var(--aacp-fg)", fontSize: 13, fontFamily: "inherit" }} />
                    <input data-neu="field" type="tel" aria-label="WhatsApp" autoComplete="tel" maxLength={32} disabled={budgetSending} placeholder="WhatsApp (11) 99999-9999" value={budgetPhone} onChange={(e) => setBudgetPhone(e.target.value)} style={{ padding: "10px 12px", borderRadius: 8, border: "1px solid var(--aacp-line)", background: "var(--aacp-bg, #08080c)", color: "var(--aacp-fg)", fontSize: 13, fontFamily: "inherit" }} />
                    <textarea data-neu="field" aria-label="Observação" maxLength={2000} disabled={budgetSending} placeholder="Observação (opcional)" value={budgetNote} onChange={(e) => setBudgetNote(e.target.value)} rows={2} style={{ padding: "10px 12px", borderRadius: 8, border: "1px solid var(--aacp-line)", background: "var(--aacp-bg, #08080c)", color: "var(--aacp-fg)", fontSize: 13, fontFamily: "inherit", resize: "none" }} />
                <button data-neu="control"
                  type="button"
                  disabled={updating || !budgetName.trim() || !budgetEmail.trim() || !budgetPhone.trim() || budgetSending}
                  onClick={async () => {
                    if (!onBudgetSubmit || budgetSending) return;
                    setBudgetError(null);
                    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(budgetEmail.trim()) || !/^\d{10,15}$/.test(budgetPhone.replace(/\D/g, ""))) {
                      setBudgetError("Informe um email válido e um WhatsApp com DDD.");
                      return;
                    }
                    setBudgetSending(true);
                    try {
                      await onBudgetSubmit({ customerName: budgetName.trim(), customerEmail: budgetEmail.trim(), customerPhone: budgetPhone.trim(), note: budgetNote.trim() || undefined });
                      setBudgetSent(true);
                      setBudgetName(""); setBudgetEmail(""); setBudgetPhone(""); setBudgetNote("");
                    } catch {
                      setBudgetError("Não foi possível enviar a solicitação. Seus itens foram mantidos. Tente novamente.");
                    }
                    setBudgetSending(false);
                  }}
                  style={{ width: "100%", height: 44, borderRadius: 10, border: "none", background: "var(--aacp-accent, #0f766e)", color: "#fff", fontSize: 13, fontWeight: 700, cursor: "pointer", fontFamily: "inherit", opacity: (!budgetName.trim() || !budgetEmail.trim() || !budgetPhone.trim()) ? 0.5 : 1 }}
                >
                  {budgetSending ? "Enviando..." : "Enviar solicitação"}
                </button>
              </div>
            ) : (
              <button data-neu="primary"
                type="button"
                onClick={mode === "budget" ? () => setShowBudgetForm(true) : onCheckout}
                disabled={updating || budgetSending}
                style={{
                  width: "100%",
                  display: "flex",
                  justifyContent: "center",
                  alignItems: "center",
                  textAlign: "center",
                  height: "48px",
                  borderRadius: "12px",
                  border: "none",
                  background: "var(--aacp-accent, #0f766e)",
                  color: "#fff",
                  fontSize: "14px",
                  fontWeight: 700,
                  cursor: "pointer",
                  fontFamily: "inherit",
                  letterSpacing: "0.01em",
                  boxShadow: "0 4px 16px color-mix(in srgb, var(--aacp-accent, #0f766e) 35%, transparent)",
                  transition: "transform 0.15s ease, box-shadow 0.15s ease",
                }}
                onMouseEnter={(e) => { e.currentTarget.style.transform = "translateY(-1px)"; e.currentTarget.style.boxShadow = "0 8px 24px color-mix(in srgb, var(--aacp-accent) 45%, transparent)"; }}
                onMouseLeave={(e) => { e.currentTarget.style.transform = "none"; e.currentTarget.style.boxShadow = "0 4px 16px color-mix(in srgb, var(--aacp-accent) 35%, transparent)"; }}
              >
                {mode === "budget" ? "Solicitar orçamento" : "Finalizar pedido"}
              </button>
            )}
              </>
            )}

            {onClose && (
              <button data-neu="control"
                type="button"
                onClick={budgetSending ? undefined : onClose}
                style={{
                  width: "100%",
                  display: "flex",
                  justifyContent: "center",
                  alignItems: "center",
                  textAlign: "center",
                  height: "40px",
                  borderRadius: "10px",
                  border: "1px solid var(--aacp-line)",
                  background: "transparent",
                  color: "var(--aacp-muted)",
                  fontSize: "12px",
                  fontWeight: 500,
                  cursor: "pointer",
                  fontFamily: "inherit",
                  transition: "border-color 0.15s, color 0.15s",
                }}
                onMouseEnter={(e) => { e.currentTarget.style.borderColor = "var(--aacp-accent)"; e.currentTarget.style.color = "var(--aacp-fg)"; }}
                onMouseLeave={(e) => { e.currentTarget.style.borderColor = "var(--aacp-line)"; e.currentTarget.style.color = "var(--aacp-muted)"; }}
              >
                Continuar comprando
              </button>
            )}
          </div>
        )}

        {/* Budget sent confirmation */}
        {budgetSent && (
          <div role="status" style={{ padding: "24px 18px", textAlign: "center", display: "flex", flexDirection: "column", alignItems: "center", gap: 10 }}>
            <div style={{ width: 40, height: 40, borderRadius: "50%", background: "color-mix(in srgb, var(--aacp-accent) 15%, transparent)", display: "flex", alignItems: "center", justifyContent: "center" }}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--aacp-accent, #0f766e)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>
            </div>
            <p style={{ margin: 0, fontSize: 14, fontWeight: 600, color: "var(--aacp-fg)" }}>Orçamento enviado!</p>
            <p style={{ margin: 0, fontSize: 12, color: "var(--aacp-muted)" }}>Entraremos em contato em breve.</p>
            <button data-neu="control" type="button" onClick={budgetSending ? undefined : onClose} style={{ marginTop: 8, padding: "8px 16px", borderRadius: 8, border: "1px solid var(--aacp-line)", background: "transparent", color: "var(--aacp-muted)", fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}>Fechar</button>
          </div>
        )}
      </div>
    </>
  );
}
