import { couponDay as todayDate } from "./coupon-dates.js";
import { useCallback, useEffect, useState } from "react";
import { useApi } from "../../hooks/useApi.js";
import { showToast } from "../../components/Toast.js";
import { DashboardHttpError } from "../../api-client.js";
export interface Coupon {
  status?: string; id: string; code: string; discountType: "percent" | "fixed" | "free_shipping"; discountValue: number;
  minCartValue?: number; maxUses?: number; usedCount: number; startsAt?: string; expiresAt?: string;
  maxPerBuyer?: number; allowedSkus?: string[]; blockedSkus?: string[]; allowedRegions?: string[]; blockedRegions?: string[];
  productId?: string; categoryId?: string; isActive: boolean; createdAt: string;
}
export interface CreateCouponForm {
  code: string; discountType: Coupon["discountType"]; discountValue: string;
  minCartValue: string; maxUses: string; startsAt: string; expiresAt: string;
}
const defaultForm = (): CreateCouponForm => ({ code: "", discountType: "percent", discountValue: "10", minCartValue: "", maxUses: "", startsAt: todayDate(), expiresAt: "" });
export function useCouponsPage(onCreated?: (code: string) => void) {
  const api = useApi();
  const [coupons, setCoupons] = useState<Coupon[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [showForm, setShowForm] = useState(Boolean(onCreated));
  const [form, setForm] = useState<CreateCouponForm>(defaultForm);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<keyof CreateCouponForm, string>>>({});
  const [validationAttempt, setValidationAttempt] = useState(0);
  const [formError, setFormError] = useState<string | null>(null);
  const [mutatingId, setMutatingId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const loadCoupons = useCallback(async () => {
    setLoading(true); setLoadError(null);
    try { const data = await api.listCoupons(); setCoupons((data ?? []) as unknown as Coupon[]); }
    catch { setLoadError("Não foi possível carregar os cupons. Tente novamente."); }
    finally { setLoading(false); }
  }, [api]);
  useEffect(() => { if (!onCreated) void loadCoupons(); }, [loadCoupons, onCreated]);
  function patch(p: Partial<CreateCouponForm>) {
    setForm(previous => ({ ...previous, ...p })); setFormError(null);
    setFieldErrors(previous => {
      const next = { ...previous };
      for (const key of Object.keys(p) as Array<keyof CreateCouponForm>) delete next[key];
      if (p.discountType) delete next.discountValue;
      if (p.startsAt !== undefined) delete next.expiresAt;
      return next;
    });
  }
  function generateCode() {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let code = "";
    for (let i = 0; i < 8; i++) code += chars[Math.floor(Math.random() * chars.length)];
    patch({ code });
  }
  async function handleCreate(publish = true) {
    if (creating) return;
    const errors: Partial<Record<keyof CreateCouponForm, string>> = {};
    if (!form.code.trim()) errors.code = "Informe um código para o cupom.";
    const discount = Number(form.discountValue);
    if (form.discountType !== "free_shipping") {
      if (!Number.isFinite(discount) || discount <= 0) errors.discountValue = "Informe um desconto maior que zero.";
      else if (form.discountType === "percent" && discount > 100) errors.discountValue = "O percentual deve ser de até 100%.";
    }
    if (form.minCartValue && (!Number.isFinite(Number(form.minCartValue)) || Number(form.minCartValue) < 0)) errors.minCartValue = "Informe um valor maior ou igual a zero.";
    if (form.maxUses && (!Number.isInteger(Number(form.maxUses)) || Number(form.maxUses) < 1)) errors.maxUses = "Informe um número inteiro maior que zero.";
    if (form.expiresAt && form.expiresAt < todayDate()) errors.expiresAt = "Escolha hoje ou uma data futura.";
    else if (form.expiresAt && form.expiresAt < (form.startsAt || todayDate())) errors.expiresAt = "A data final não pode ser anterior ao início.";
    setFieldErrors(errors); setFormError(null);
    setValidationAttempt(attempt => attempt + 1);
    if (Object.keys(errors).length) return;
    setCreating(true);
    try {
      await api.createCoupon({ code: form.code.toUpperCase().trim(), discount_type: form.discountType,
        discount_value: form.discountType === "free_shipping" ? 0 : discount,
        min_cart_value: form.minCartValue ? Number(form.minCartValue) : undefined,
        max_uses: form.maxUses ? Number(form.maxUses) : undefined,
        starts_at: form.startsAt || todayDate(), expires_at: form.expiresAt || undefined, is_active: publish });
      showToast("success", `Cupom ${form.code.toUpperCase().trim()} criado`);
      setForm(defaultForm());
      setShowForm(false);
      if (onCreated) onCreated(form.code.toUpperCase().trim());
      else await loadCoupons();
    } catch (error) {
      if (error instanceof DashboardHttpError && error.status === 409) {
        setFieldErrors(previous => ({ ...previous, code: "Este código já existe nesta loja. Escolha outro código." }));
        setValidationAttempt(attempt => attempt + 1);
        setFormError("Escolha um código diferente para criar o cupom. Seus dados foram mantidos.");
      } else setFormError("Não foi possível criar o cupom. Seus dados foram mantidos. Revise o código e tente novamente.");
    }
    finally { setCreating(false); }
  }
  async function handleDelete(id: string): Promise<boolean> {
    if (mutatingId) return false;
    setMutatingId(id); setDeleteError(null);
    try {
      await api.deleteCoupon(id);
      setCoupons(previous => previous.filter(coupon => coupon.id !== id));
      showToast("success", "Cupom arquivado"); return true;
    } catch { setDeleteError("Não foi possível arquivar o cupom. Tente novamente."); return false; }
    finally { setMutatingId(null); }
  }
  async function handleToggleActive(id: string, currentlyActive: boolean) {
    if (mutatingId) return;
    setMutatingId(id);
    try {
      await api.toggleCoupon(id, !currentlyActive);
      setCoupons(previous => previous.map(coupon => coupon.id === id ? { ...coupon, isActive: !currentlyActive } : coupon));
      showToast("success", currentlyActive ? "Cupom pausado" : "Cupom ativado");
    } catch { showToast("error", "Não foi possível alterar o status do cupom. Tente novamente."); }
    finally { setMutatingId(null); }
  }
  return { allowDraft: !onCreated, coupons, loading, loadError, reload: loadCoupons, creating, showForm, form, fieldErrors, validationAttempt, formError, patch, generateCode,
    openForm: () => { setFormError(null); setFieldErrors({}); setShowForm(true); }, closeForm: () => { if (!creating) setShowForm(false); },
    mutatingId, deleteError, clearDeleteError: () => setDeleteError(null), handleCreate, handleDelete, handleToggleActive };
}
