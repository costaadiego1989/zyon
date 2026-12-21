import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Percent, DollarSign, Ticket, BadgePercent, Sparkles } from "lucide-react";
import { ToggleSwitch } from "../../../components/ToggleSwitch.js";
import { CouponCombobox } from "./CouponCombobox.js";
import { RulesList } from "../../checkout-settings/components/RulesList.js";
import { RuleEditor } from "../../checkout-settings/components/RuleEditor.js";
import { PrefixInput } from "../../../components/PrefixInput.js";
import { Button } from "../../../components/Button.js";
import { showToast } from "../../../components/Toast.js";
import { useCatalogApi } from "../../../hooks/api/useCatalogApi.js";
import { usePlanFeatures } from "../../../hooks/api/usePlanFeatures.js";
import { reportError } from "../../../hooks/useErrorReporter.js";
import { reaisToCents, applyCurrencyMask, centsToReais } from "../../../utils/currency.js";
import type { AdvancedRule } from "../../checkout-settings/lib/draft.js";
import type { CreatePromotionPayload, ProductPromotion } from "../../../api/endpoints/catalog.js";
// RuleEditor + RulesList rely on the checkout-settings stylesheet (cfg-* classes,
// --cfg-* tokens, the slide-in side panel). Import it here so the reused rule
// builder renders styled inside the product form instead of as raw markup.
import "../../checkout-settings/checkout-settings-page.css";

type DiscountMode = "percent" | "fixed" | "promo_price" | "coupon";

const MODES: Array<{ value: DiscountMode; label: string; icon: React.ReactNode }> = [
  { value: "percent", label: "Desconto %", icon: <Percent size={14} /> },
  { value: "fixed", label: "Valor fixo (R$)", icon: <DollarSign size={14} /> },
  { value: "promo_price", label: "Preço promocional", icon: <BadgePercent size={14} /> },
  { value: "coupon", label: "Vincular cupom", icon: <Ticket size={14} /> },
];

/** Build a `datetime-local`-compatible string (YYYY-MM-DDTHH:mm) from a Date, local tz. */
function toLocalInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const inputStyle: React.CSSProperties = {
  width: "100%",
  padding: "8px 12px",
  borderRadius: 8,
  border: "1px solid var(--color-border)",
  font: "13px var(--font-sans)",
  color: "var(--color-text)",
  outline: "none",
  background: "var(--surface-1)",
};

const labelSpanStyle: React.CSSProperties = {
  font: "600 12px var(--font-sans)",
  color: "var(--color-text)",
  display: "block",
  marginBottom: 4,
};

export interface PromotionSectionProps {
  merchantId: string;
  productId: string | null; // null when in create mode
  variantSkus: string[];
  lowestPrice?: number;
  onPromoError?: (error: string | null) => void;
  onPendingPromoChange?: (config: CreatePromotionPayload | null) => void;
  onPendingRulesChange?: (config: { rules: AdvancedRule[]; productSkus: string[] } | null) => void;
}

export function PromotionSection({ merchantId, productId, variantSkus, lowestPrice, onPromoError, onPendingPromoChange, onPendingRulesChange }: PromotionSectionProps) {
  const catalog = useCatalogApi();
  const { hasFeature } = usePlanFeatures();
  const advancedRulesEnabled = hasFeature("advancedRules");
  const rulesContext = useMemo(() => ({ merchantId, productId, advancedRulesEnabled }), [merchantId, productId, advancedRulesEnabled]);
  const currentRulesContext = useRef<typeof rulesContext | null>(rulesContext);
  currentRulesContext.current = rulesContext;
  const isCreateMode = !productId;

  const now = useMemo(() => new Date(), []);
  const defaultEnd = useMemo(() => new Date(Date.now() + 30 * 24 * 60 * 60 * 1000), []);

  const [enabled, setEnabled] = useState(false);
  const [mode, setMode] = useState<DiscountMode>("promo_price");
  const [percent, setPercent] = useState("");
  const [fixedReais, setFixedReais] = useState("");
  const [promoPriceReais, setPromoPriceReais] = useState("");
  const [couponCode, setCouponCode] = useState("");
  const [startsAt, setStartsAt] = useState(toLocalInput(now));
  const [endsAt, setEndsAt] = useState(toLocalInput(defaultEnd));
  const [saving, setSaving] = useState(false);
  const [promo, setPromo] = useState<ProductPromotion | null>(null);
  const [promoLoaded, setPromoLoaded] = useState(!productId);
  const [promoLoadError, setPromoLoadError] = useState<string | null>(null);
  const [promoReloadKey, setPromoReloadKey] = useState(0);

  // Advanced rules (plan-gated)
  const [rules, setRules] = useState<AdvancedRule[]>([]);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<AdvancedRule | null>(null);
  const [savingRules, setSavingRules] = useState(false);
  const [rulesLoaded, setRulesLoaded] = useState(!productId);

  useEffect(() => {
    let cancelled = false;
    setPromo(null);
    setEnabled(false);
    setMode("promo_price");
    setPromoPriceReais("");
    setPromoLoadError(null);
    setPromoLoaded(!productId);

    if (!productId) {
      setEnabled(false);
      setMode("promo_price");
      setPercent("");
      setFixedReais("");
      setPromoPriceReais("");
      setCouponCode("");
      setStartsAt(toLocalInput(now));
      setEndsAt(toLocalInput(defaultEnd));
      return () => { cancelled = true; };
    }

    void catalog.listProductPromotions(merchantId, productId).then(({ promotions }) => {
      if (cancelled) return;
      const saved = promotions[0] ?? null;
      setPromo(saved);
      setPromoLoaded(true);

      if (!saved) {
        setEnabled(false);
        return;
      }

      setEnabled(saved.isActive);
      setPercent("");
      setFixedReais("");
      setPromoPriceReais("");
      setCouponCode("");

      if (saved.couponId) {
        setMode("coupon");
        setCouponCode(saved.couponId);
      } else if (saved.promoPriceInCents != null) {
        setMode("promo_price");
        setPromoPriceReais(centsToReais(saved.promoPriceInCents));
      } else if (saved.discountType === "fixed") {
        setMode("fixed");
        setFixedReais(centsToReais(saved.discountValue ?? 0));
      } else {
        setMode("percent");
        setPercent(saved.discountValue == null ? "" : String(saved.discountValue));
      }

      const savedStartsAt = new Date(saved.startsAt);
      const savedEndsAt = new Date(saved.endsAt);
      if (!Number.isNaN(savedStartsAt.getTime())) setStartsAt(toLocalInput(savedStartsAt));
      if (!Number.isNaN(savedEndsAt.getTime())) setEndsAt(toLocalInput(savedEndsAt));
    }).catch((error) => {
      if (cancelled) return;
      setPromoLoaded(true);
      setPromoLoadError("Não foi possível carregar a promoção deste produto.");
      showToast("error", "Não foi possível carregar a promoção deste produto");
      reportError({ source: "PromotionSection.loadPromotion", error });
    });

    return () => { cancelled = true; };
  }, [catalog, merchantId, productId, now, defaultEnd, promoReloadKey]);

  useEffect(() => {
    let cancelled = false;
    currentRulesContext.current = rulesContext;
    setRules([]);
    setEditorOpen(false);
    setEditingRule(null);
    setSavingRules(false);
    setRulesLoaded(!productId || !advancedRulesEnabled);
    if (productId && advancedRulesEnabled) {
      catalog.getProductAdvancedRules(merchantId, productId).then(({ rules: saved }) => {
        if (cancelled || currentRulesContext.current !== rulesContext) return;
        setRules(saved);
        setRulesLoaded(true);
      }).catch((error) => {
        if (!cancelled && currentRulesContext.current === rulesContext) {
          showToast("error", "Não foi possível carregar as regras deste produto");
          reportError({ source: "PromotionSection.loadRules", error });
        }
      });
    }
    return () => {
      cancelled = true;
      if (currentRulesContext.current === rulesContext) currentRulesContext.current = null;
    };
  }, [catalog, merchantId, productId, advancedRulesEnabled, rulesContext]);

  const buildPromotionPayload = useCallback((): CreatePromotionPayload => {
    const payload: CreatePromotionPayload = {
      isActive: enabled,
      startsAt: new Date(startsAt).toISOString(),
      endsAt: new Date(endsAt).toISOString(),
      couponId: null,
      discountType: null,
      discountValue: null,
      promoPriceInCents: null,
    };
    if (mode === "percent") {
      payload.discountType = "percent";
      payload.discountValue = Math.max(0, Math.min(100, Number(percent) || 0));
    } else if (mode === "fixed") {
      payload.discountType = "fixed";
      payload.discountValue = reaisToCents(fixedReais); // cents
    } else if (mode === "promo_price") {
      payload.promoPriceInCents = reaisToCents(promoPriceReais);
    } else if (mode === "coupon") {
      payload.couponId = couponCode || null;
    }
    return payload;
  }, [enabled, startsAt, endsAt, mode, percent, fixedReais, promoPriceReais, couponCode]);

  const promoCents = reaisToCents(promoPriceReais);
  const error = !enabled ? null
    : !Number.isFinite(Date.parse(startsAt)) || !(Date.parse(endsAt) > Date.parse(startsAt))
      ? "Informe o início e um fim posterior ao início da promoção."
    : mode === "promo_price" && (!Number.isSafeInteger(promoCents) || promoCents <= 0)
      ? "Informe um preço promocional maior que zero."
    : mode === "promo_price" && lowestPrice !== undefined && promoCents >= lowestPrice
      ? "O preço promocional deve ser menor que o preço normal de todas as opções."
    : mode === "percent" && !(Number(percent) > 0 && Number(percent) <= 100)
      ? "Informe um desconto de 1 a 100%."
    : mode === "fixed" && reaisToCents(fixedReais) <= 0 ? "Informe o valor do desconto."
    : mode === "coupon" && !couponCode ? "Selecione um cupom." : null;

  useEffect(() => {
    if (!isCreateMode) return;
    onPromoError?.(error);
    onPendingPromoChange?.(enabled && !error ? buildPromotionPayload() : null);
  }, [isCreateMode, onPromoError, error, onPendingPromoChange, enabled, buildPromotionPayload]);

  // Create mode: lift configured advanced rules up to the parent.
  useEffect(() => {
    if (!isCreateMode || !onPendingRulesChange) return;
    onPendingRulesChange(advancedRulesEnabled && rules.length > 0 ? { rules, productSkus: variantSkus } : null);
  }, [isCreateMode, onPendingRulesChange, rules, variantSkus, advancedRulesEnabled]);

  async function handleSavePromotion() {
    if (isCreateMode || !productId || error) return; // create mode defers to parent post-save
    setSaving(true);
    try {
      const payload = buildPromotionPayload();
      const saved = promo?.id
        ? await catalog.updatePromotion(merchantId, productId, promo.id, payload)
        : await catalog.createPromotion(merchantId, productId, payload);
      setPromo(saved);
      showToast("success", promo?.id ? "Promoção atualizada" : "Promoção criada");
    } catch (e) {
      showToast("error", e instanceof Error ? e.message : "Erro ao salvar promoção");
      reportError({ source: "PromotionSection.savePromotion", error: e });
    } finally {
      setSaving(false);
    }
  }

  async function handleTogglePromotion(nextActive: boolean) {
    if (isCreateMode || !productId || !promo?.id) {
      setEnabled(nextActive);
      return;
    }

    setSaving(true);
    try {
      const saved = await catalog.togglePromotion(merchantId, productId, promo.id, nextActive);
      setPromo(saved);
      setEnabled(saved.isActive);
      showToast("success", saved.isActive ? "Promoção ativada" : "Promoção desativada");
    } catch (error) {
      showToast("error", "Não foi possível alterar a promoção");
      reportError({ source: "PromotionSection.togglePromotion", error });
    } finally {
      setSaving(false);
    }
  }

  async function handleDeletePromotion() {
    if (isCreateMode || !productId || !promo?.id) return;

    setSaving(true);
    try {
      await catalog.deletePromotion(merchantId, productId, promo.id);
      setPromo(null);
      setEnabled(false);
      showToast("success", "Promoção removida");
    } catch (error) {
      showToast("error", "Não foi possível remover a promoção");
      reportError({ source: "PromotionSection.deletePromotion", error });
    } finally {
      setSaving(false);
    }
  }

  async function persistRules(next: AdvancedRule[]) {
    // Create mode: don't hit the API (no productId yet). The parent lifts the
    // rules via onPendingRulesChange and persists them after the product saves.
    if (isCreateMode || !productId || !rulesLoaded || !advancedRulesEnabled || currentRulesContext.current !== rulesContext) return;
    setSavingRules(true);
    try {
      await catalog.upsertProductAdvancedRules(merchantId, productId, {
        rules: next,
        productSkus: variantSkus,
      });
      if (currentRulesContext.current !== rulesContext) return;
      showToast("success", "Regras avançadas salvas");
    } catch (e) {
      if (currentRulesContext.current !== rulesContext) return;
      const saved = await catalog.getProductAdvancedRules(merchantId, productId).catch(() => null);
      if (currentRulesContext.current !== rulesContext) return;
      if (saved) setRules(saved.rules);
      showToast("error", "Regras avançadas indisponíveis no momento");
      reportError({ source: "PromotionSection.upsertAdvancedRules", error: e });
    } finally {
      if (currentRulesContext.current === rulesContext) setSavingRules(false);
    }
  }

  return (
    <section style={{ background: "var(--surface-2)", border: "1px solid var(--color-border)", borderRadius: 14, padding: "20px 22px" }}>
      <label style={{ display: "flex", alignItems: "center", gap: 10, cursor: "pointer" }}>
        <ToggleSwitch
          checked={enabled}
          disabled={saving || !promoLoaded || !!promoLoadError}
          onChange={(nextActive) => { void handleTogglePromotion(nextActive); }}
        />
        <div style={{ flex: 1 }}>
          <div style={{ font: "600 12px var(--font-sans)", color: "var(--color-text)" }}>
            Produto em promoção
          </div>
          <div style={{ font: "11px var(--font-sans)", color: "var(--color-text-muted)" }}>
            {enabled ? "Sim. Confira o valor e a validade da oferta." : "Não. Ative para definir o preço promocional."}
          </div>
        </div>
      </label>

      {promoLoadError && !isCreateMode && (
        <div role="alert" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginTop: 14, padding: "10px 12px", borderRadius: 8, background: "var(--color-danger-subtle, rgba(220, 38, 38, 0.12))", color: "var(--color-danger, #dc2626)", font: "12px var(--font-sans)" }}>
          <span>{promoLoadError}</span>
          <Button variant="ghost" size="sm" onClick={() => setPromoReloadKey((current) => current + 1)}>Tentar novamente</Button>
        </div>
      )}

      {promo?.id && !enabled && !isCreateMode && (
        <div style={{ marginTop: 14 }}>
          <Button variant="ghost" size="sm" disabled={saving} onClick={() => void handleDeletePromotion()}>
            Remover promoção
          </Button>
        </div>
      )}

      {enabled && (
        <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 16, marginTop: 18 }}>
          {/* Discount mode selector (segmented) */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(115px, 100%), 1fr))", gap: 8 }}>
            {MODES.map((m) => (
              <button
                key={m.value}
                type="button"
                aria-pressed={mode === m.value}
                onClick={() => setMode(m.value)}
                style={{
                  padding: "10px 8px",
                  borderRadius: 8,
                  border: `2px solid ${mode === m.value ? "var(--color-brand-hover)" : "var(--color-border)"}`,
                  background: mode === m.value ? "var(--color-brand-subtle)" : "var(--surface-1)",
                  color: mode === m.value ? "var(--color-brand-hover)" : "var(--color-text)",
                  cursor: "pointer",
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  gap: 6,
                  font: "600 11px var(--font-sans)",
                  transition: "all 0.15s",
                }}
              >
                {m.icon}
                {m.label}
              </button>
            ))}
          </div>

          {/* Discount value + date range — inline row */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(210px, 100%), 1fr))", alignItems: "end", gap: 12 }}>
            {mode === "percent" && (
              <div style={{ minWidth: 0 }}>
                <span style={labelSpanStyle}>Desconto (%)</span>
                <PrefixInput
                  prefix="%"
                  inputMode="decimal"
                  value={percent}
                  onChange={(v) => setPercent(v.replace(/[^\d]/g, "").slice(0, 3))}
                  placeholder="10"
                />
              </div>
            )}
            {mode === "fixed" && (
              <div style={{ minWidth: 0 }}>
                <span style={labelSpanStyle}>Valor fixo (R$)</span>
                <PrefixInput
                  prefix="R$"
                  inputMode="decimal"
                  value={fixedReais}
                  onChange={(v) => setFixedReais(applyCurrencyMask(v))}
                  placeholder="0,00"
                />
              </div>
            )}
            {mode === "promo_price" && (
              <div style={{ minWidth: 0 }}>
                <PrefixInput
                  label="Preço promocional (R$)"
                  prefix="R$"
                  inputMode="decimal"
                  value={promoPriceReais}
                  onChange={(v) => setPromoPriceReais(applyCurrencyMask(v))}
                  placeholder="0,00"
                />
              </div>
            )}
            {mode === "coupon" && (
              <div style={{ minWidth: 0 }}>
                <span style={labelSpanStyle}>Cupom</span>
                <CouponCombobox value={couponCode} onChange={setCouponCode} disabled={saving} />
              </div>
            )}
            <label style={{ minWidth: 0 }}>
              <span style={labelSpanStyle}>Início</span>
              <input
                type="datetime-local"
                value={startsAt}
                disabled={saving}
                onChange={(e) => setStartsAt(e.target.value)}
                onFocus={(e) => { try { (e.currentTarget as any).showPicker?.(); } catch { /* not supported */ } }}
                onClick={(e) => { try { (e.currentTarget as any).showPicker?.(); } catch { /* not supported */ } }}
                style={{ ...inputStyle, cursor: "pointer" }}
              />
            </label>
            <label style={{ minWidth: 0 }}>
              <span style={labelSpanStyle}>Fim</span>
              <input
                type="datetime-local"
                value={endsAt}
                disabled={saving}
                onChange={(e) => setEndsAt(e.target.value)}
                onFocus={(e) => { try { (e.currentTarget as any).showPicker?.(); } catch { /* not supported */ } }}
                onClick={(e) => { try { (e.currentTarget as any).showPicker?.(); } catch { /* not supported */ } }}
                style={{ ...inputStyle, cursor: "pointer" }}
              />
            </label>
          </div>

          {error && <div role="alert" style={{ color: "var(--color-error)", fontSize: 12 }}>{error}</div>}
          {isCreateMode ? (
            <p style={{ font: "12px var(--font-sans)", color: "var(--color-text-faint)", margin: 0 }}>
              A promoção será salva junto com o produto.
            </p>
          ) : (
            <div>
              <Button variant="primary" size="sm" arrow disabled={saving || !!error} onClick={() => void handleSavePromotion()}>
                {saving ? "Salvando..." : promo?.id ? "Atualizar promoção" : "Salvar promoção"}
              </Button>
              {promo?.id && (
                <Button variant="ghost" size="sm" disabled={saving} onClick={() => void handleDeletePromotion()} style={{ marginLeft: 8 }}>
                  Remover promoção
                </Button>
              )}
            </div>
          )}

        </div>
      )}

      {/* Advanced rules can exist independently of the product price. */}
      {(enabled || advancedRulesEnabled) && (
          <div style={{ borderTop: "1px solid var(--color-border)", paddingTop: 16, marginTop: 4 }}>
            <h4 style={{ font: "600 12px var(--font-mono)", color: "var(--color-text-faint)", letterSpacing: "0.05em", marginBottom: 10, display: "inline-flex", alignItems: "center", gap: 8 }}>
              <Sparkles size={13} /> Regras avançadas
            </h4>
            {advancedRulesEnabled ? (
              <div className="cfg-page">
                <RulesList
                  rules={rules}
                  busy={savingRules || !rulesLoaded}
                  onAdd={() => {
                    setEditingRule(null);
                    setEditorOpen(true);
                  }}
                  onEdit={(id) => {
                    const r = rules.find((x) => x.id === id);
                    if (r) {
                      setEditingRule(r);
                      setEditorOpen(true);
                    }
                  }}
                  onDelete={(id) => {
                    const next = rules.filter((r) => r.id !== id);
                    setRules(next);
                    void persistRules(next);
                  }}
                  onToggle={(id, ruleEnabled) => {
                    const next = rules.map((r) => (r.id === id ? { ...r, enabled: ruleEnabled } : r));
                    setRules(next);
                    void persistRules(next);
                  }}
                  onReorder={(reordered) => {
                    setRules(reordered);
                    void persistRules(reordered);
                  }}
                />
                {editorOpen && (
                  <RuleEditor
                    saveLabel={productId ? "Salvar regra" : "Aplicar ao rascunho"}
                    saveHint={productId ? "A regra será salva para este produto ao confirmar." : "A regra será criada junto com o produto."}
                    rule={editingRule}
                    busy={savingRules || !rulesLoaded}
                    onSave={(rule) => {
                      const exists = rules.some((r) => r.id === rule.id);
                      const next = exists ? rules.map((r) => (r.id === rule.id ? rule : r)) : [...rules, rule];
                      setRules(next);
                      setEditorOpen(false);
                      setEditingRule(null);
                      void persistRules(next);
                    }}
                    onCancel={() => {
                      setEditorOpen(false);
                      setEditingRule(null);
                    }}
                  />
                )}
              </div>
            ) : (
              <p style={{ font: "12px var(--font-sans)", color: "var(--color-text-faint)", margin: 0 }}>
                Disponível no plano Growth+.
              </p>
            )}
          </div>
      )}
    </section>
  );
}
