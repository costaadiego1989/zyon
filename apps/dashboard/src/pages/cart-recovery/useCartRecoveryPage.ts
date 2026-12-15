import { useCallback, useEffect, useRef, useState } from "react";
import { useApi } from "../../hooks/useApi.js";
import { reportError } from "../../hooks/useErrorReporter.js";
import { showToast } from "../../components/Toast.js";
import { normalizeCartRecoveryMetrics } from "../../api/endpoints/cart-recovery-metrics.js";
import type { CartRecoveryMetrics, CartRecoveryAttempt, CartRecoveryStrategyKey, CartRecoveryStrategyConfig } from "../../api/endpoints/cart-recovery.js";

export interface CouponOption {
  id: string; code: string; discountType: string; discountValue: number;
  isActive: boolean; startsAt?: string; expiresAt?: string; maxUses?: number; usedCount?: number;
}
export interface RuleOption { id: string; name: string; }

function eligibleCoupons(couponData: CouponOption[]) {
      const now = Date.now();
      return couponData.filter(c => c.isActive
        && (!c.startsAt || new Date(c.startsAt).getTime() <= now)
        && (!c.expiresAt || new Date(c.expiresAt).getTime() > now)
        && (!c.maxUses || (c.usedCount ?? 0) < c.maxUses));
}

export function useCartRecoveryPage(strategyOnly = false, onRuleCreated?: (rule: import("@zyon/shared-types").AdvancedRule) => void) {
  const api = useApi();
  const [metrics, setMetrics] = useState<CartRecoveryMetrics | null>(null);
  const [config, setConfig] = useState<CartRecoveryStrategyConfig>({ active_strategy: "offer_coupon" });
  const [savingKey, setSavingKey] = useState<CartRecoveryStrategyKey | null>(null);
  const saving = useRef(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [loadVersion, setLoadVersion] = useState(0);
  const [coupons, setCoupons] = useState<CouponOption[]>([]);
  const [rules, setRules] = useState<RuleOption[]>([]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    Promise.all([
      strategyOnly ? null : api.getCartRecoveryMetrics(),
      api.getCartRecoveryConfig(), api.listCoupons(), api.getCheckoutSettings(),
    ]).then(([rawMetrics, savedConfig, couponData, settings]) => {
      if (cancelled) return;
      if (rawMetrics) setMetrics(normalizeCartRecoveryMetrics(rawMetrics));
      setConfig(savedConfig);
      setCoupons(eligibleCoupons(couponData as unknown as CouponOption[]));
      setRules((settings.advancedRules ?? []).filter(rule => rule.enabled).map(rule => ({ id: rule.id, name: rule.name })));
    }).catch(cause => {
      if (cancelled) return;
      reportError({ source: "cart-recovery.load", error: cause });
      setError("Não foi possível carregar a recuperação de carrinho. Tente novamente.");
    }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [api, loadVersion, strategyOnly]);

  const saveConfig = useCallback(async (patch: Partial<CartRecoveryStrategyConfig>): Promise<boolean> => {
    if (saving.current || loading || error) return false;
    const previousConfig = config;
    const nextConfig = { ...config, ...patch };
    saving.current = true;
    setSaveError(null);
    setSavingKey(patch.active_strategy ?? config.active_strategy);
    setConfig(nextConfig);
    try {
      // The API saves config and the single selected strategy in one transaction.
      const saved = await api.patchCartRecoveryConfig(patch);
      setConfig(saved);
      showToast("success", "Configuração salva");
      return true;
    } catch (cause) {
      setConfig(previousConfig);
      reportError({ source: "cart-recovery.config", error: cause });
      setSaveError("Não foi possível salvar. A configuração anterior foi restaurada. Confira sua escolha e tente novamente.");
      return false;
    } finally {
      saving.current = false;
      setSavingKey(null);
    }
  }, [api, config, loading, error]);

  const selectStrategy = useCallback((key: CartRecoveryStrategyKey) => {
    if (key === config.active_strategy) return Promise.resolve(true);
    return saveConfig({ active_strategy: key });
  }, [config.active_strategy, saveConfig]);

  async function refreshIncentive(kind:"coupon"|"rule",id:string) {
    setSaveError(null);
    try {
      if (kind==="coupon"){
        const options=eligibleCoupons(await api.listCoupons() as unknown as CouponOption[]);
        setCoupons(options);
        if(options.some(item=>item.code===id))return true;
      } else {
        const settings=await api.getCheckoutSettings();
        const options=settings.advancedRules.filter(item=>item.enabled).map(({id,name})=>({id,name}));
        setRules(options);
        const created=settings.advancedRules.find(rule=>rule.enabled&&rule.id===id);
        if(created){
          onRuleCreated?.(created);
          return true;
        }
      }
      setSaveError("O incentivo foi criado, mas ainda não está disponível para uso.");
    } catch(error) {
      reportError({source:"recovery.incentives",error,severity:"warning"});
      setSaveError("Incentivo criado. Recarregue as opções para confirmar o vínculo.");
    }
    return false;
  }

  return { refreshIncentive, metrics, config, savingKey, loading, error, saveError,
    retry: () => setLoadVersion(value => value + 1), selectStrategy, saveConfig, coupons, rules };
}
