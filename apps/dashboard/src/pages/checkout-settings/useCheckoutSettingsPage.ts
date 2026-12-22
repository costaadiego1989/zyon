import { useEffect, useRef, useState } from "react";
import type { CheckoutSettings, CheckoutTriggerName, IdleChannel } from "@zyon/shared-types";
import {
  DashboardHttpError,
  type MerchantProfile as MerchantMeProfile,
} from "../../api-client.js";
import { useApi } from "../../hooks/useApi.js";
import { useErrorReporter } from "../../hooks/useErrorReporter.js";
import { showToast } from "../../components/Toast.js";
import type { CheckoutEditorSettings } from "../../api/endpoints/checkout-settings.js";
import type { Draft, AdvancedRule } from "./lib/draft.js";
import { settingsToDraft, preserveDraft, draftChangesToPatch, draftsEqual, DEFAULT_DRAFT } from "./lib/draft.js";
import { validate, type ValidationErrors } from "./lib/validation.js";

function errText(e: unknown): string {
  if (e instanceof DashboardHttpError) {
    if (e.status === 412) {
      return "As configurações foram alteradas desde a última leitura. Recarregue-as, revise e tente salvar novamente.";
    }
    return "Não foi possível concluir a solicitação. Tente novamente.";
  }
  return "Não foi possível concluir a solicitação. Tente novamente.";
}

export interface CheckoutSettingsViewModel {
  settings: CheckoutEditorSettings | null;
  loading: boolean;
  draft: Draft | null;
  busy: boolean;
  message: { text: string; kind: "info" | "error" } | null;
  activeTab: "triggers" | "discounts" | "rules" | "conversion";
  dirty: boolean;
  reloadRequired: boolean;
  errors: ValidationErrors;
  editingRule: AdvancedRule | null;
  editorOpen: boolean;
  save: () => void;
  load: () => void;
  restoreDefaults: () => void;
  discardChanges: () => void;
  includeRecoveryRule: (rule: CheckoutSettings["advancedRules"][number]) => void;
  patchDraft: (partial: Partial<Draft>) => void;
  patchTrigger: (trigger: CheckoutTriggerName, partial: Partial<{ enabled: boolean; message: string; cooldownSeconds: number; couponCode: string }>) => void;
  setActiveTab: (tab: "triggers" | "discounts" | "rules" | "conversion") => void;
  openRuleEditor: (rule: AdvancedRule | null) => void;
  closeRuleEditor: () => void;
  addRule: (rule: AdvancedRule) => void;
  updateRule: (id: string, rule: AdvancedRule) => void;
  deleteRule: (id: string) => void;
  toggleRule: (id: string, enabled: boolean) => void;
  reorderRules: (rules: AdvancedRule[]) => void;
}

export function useCheckoutSettingsPage(props: {
  me: MerchantMeProfile | null;
}): CheckoutSettingsViewModel {
  const api = useApi();
  const { reportError } = useErrorReporter();

  const [settings, setSettings] = useState<CheckoutEditorSettings | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [savedDraft, setSavedDraft] = useState<Draft | null>(null);
  const [loading, setLoading] = useState(Boolean(props.me));
  const [saving, setSaving] = useState(false);
  const busy = loading || saving;
  const request = useRef(0);
  const [message, setMessage] = useState<{ text: string; kind: "info" | "error" } | null>(null);
  const [reloadRequired, setReloadRequired] = useState(false);
  const [activeTab, setActiveTab] = useState<"triggers" | "discounts" | "rules" | "conversion">("triggers");
  const [editingRule, setEditingRule] = useState<AdvancedRule | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);

  useEffect(() => {
    setSettings(null);
    setDraft(null);
    setSavedDraft(null);
    setMessage(null);
    setSaving(false);
    setReloadRequired(false);
    if (props.me) void load(null);
    else setLoading(false);
    return () => { request.current++; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.me?.id]);

  function applySettings(next: CheckoutEditorSettings, baseline: Draft | null) {
    const incoming = settingsToDraft(next);
    setSettings(next);
    setDraft(local => preserveDraft(incoming, local, baseline));
    setSavedDraft(incoming);
  }

  async function load(baseline = savedDraft) {
    if (!props.me || (baseline && saving)) return;
    const token = ++request.current;
    setLoading(true);
    try {
      const next = await api.getCheckoutSettings();
      if (token !== request.current) return;
      applySettings(next, baseline);
      setMessage(null);
      setReloadRequired(false);
    } catch (e) {
      if (token !== request.current) return;
      setReloadRequired(true);
      setMessage({ text: `Erro ao carregar: ${errText(e)}`, kind: "error" });
      reportError({ source: "checkout-settings.load", error: e, severity: "warning" });
    } finally {
      if (token === request.current) setLoading(false);
    }
  }

  async function save() {
    if (!draft || busy || reloadRequired || !settings || !savedDraft) return;
    if (Object.keys(validate(draft)).length > 0) {
      setMessage({ text: "Corrija os erros antes de salvar.", kind: "error" });
      return;
    }
    const channels = (["storefront", "whatsapp"] as const).filter(channel =>
      JSON.stringify(draft.idle[channel]) !== JSON.stringify(savedDraft.idle[channel]));
    const patch = draftChangesToPatch(draft, settings);
    if (!channels.length && !Object.keys(patch).length) return;
    const token = ++request.current;
    setSaving(true);
    let pending: IdleChannel | undefined;
    try {
      let current = settings;
      if (!channels.length) {
        const next = await api.patchCheckoutSettings(patch, settings.etag);
        if (request.current !== token) return;
        applySettings(next, draft);
      } else {
        // Each write advances the shared ETag. Commit the acknowledged fields
        // locally before attempting the second channel so retries stay scoped.
        let applied = { ...draft, idle: savedDraft.idle };
        for (const channel of channels) {
          pending = channel;
          const choice = draft.idle[channel];
          if (choice.mode === "legacy" || !current.idle || !current.etag) throw new Error("checkout_settings_revision_required");
          current = await api.patchCheckoutSettings({
            ...(channel === channels[0] ? patch : {}),
            idlePolicy: { channel, ...choice, expectedRevision: current.idle[channel].revision },
          }, current.etag);
          if (request.current !== token) return;
          applied = { ...applied, idle: { ...applied.idle, [channel]: choice } };
          applySettings(current, applied);
        }
      }
      setMessage(null);
      showToast("success", "Configurações salvas com sucesso");
    } catch (e) {
      if (request.current !== token) return;
      const conflict = e instanceof DashboardHttpError && e.status === 412 ||
        e instanceof Error && e.message === "checkout_settings_revision_required";
      const label = pending === "whatsapp" ? " do WhatsApp" : pending ? " do Storefront" : "";
      setMessage({ text: `Erro ao salvar as configurações${label}. ${errText(e)}`, kind: "error" });
      setReloadRequired(conflict);
      reportError({ source: "checkout-settings.save", error: e, severity: "warning" });
    } finally {
      if (request.current === token) setSaving(false);
    }
  }

  function restoreDefaults() {
    setDraft({ ...savedDraft, ...DEFAULT_DRAFT,
      // Presentation belongs to the store; this page cannot change hidden settings.
      conversion: savedDraft?.conversion ?? {},
      idle: savedDraft?.idle ?? DEFAULT_DRAFT.idle,
      mode: savedDraft?.mode ?? DEFAULT_DRAFT.mode,
      openWidgetOnTrigger: savedDraft?.openWidgetOnTrigger ?? DEFAULT_DRAFT.openWidgetOnTrigger,
      startMinimized: savedDraft?.startMinimized ?? DEFAULT_DRAFT.startMinimized,
      position: savedDraft?.position ?? DEFAULT_DRAFT.position,
      initialDelaySeconds: savedDraft?.initialDelaySeconds ?? DEFAULT_DRAFT.initialDelaySeconds,
      fabColor: savedDraft?.fabColor ?? DEFAULT_DRAFT.fabColor,
      inviteText: savedDraft?.inviteText ?? DEFAULT_DRAFT.inviteText,
      showCartBadge: savedDraft?.showCartBadge ?? DEFAULT_DRAFT.showCartBadge,
      checkoutReturnUrl: savedDraft?.checkoutReturnUrl ?? DEFAULT_DRAFT.checkoutReturnUrl,
      triggers: { ...DEFAULT_DRAFT.triggers } });
    if (!reloadRequired) setMessage({
      text: "Valores padrão carregados. Revise e salve para aplicar.",
      kind: "info",
    });
  }

  function discardChanges() {
    if (!savedDraft) return;
    setDraft({ ...savedDraft, triggers: { ...savedDraft.triggers } });
    if (!reloadRequired) setMessage(null);
  }

  function patchDraft(partial: Partial<Draft>) {
    setDraft((prev) => (prev ? { ...prev, ...partial } : prev));
  }

  function patchTrigger(
    trigger: CheckoutTriggerName,
    partial: Partial<{ enabled: boolean; message: string; cooldownSeconds: number; couponCode: string }>
  ) {
    setDraft((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        triggers: {
          ...prev.triggers,
          [trigger]: { ...prev.triggers[trigger], ...partial },
        },
      };
    });
  }

  function openRuleEditor(rule: AdvancedRule | null) {
    setEditingRule(rule);
    setEditorOpen(true);
  }

  function closeRuleEditor() {
    setEditingRule(null);
    setEditorOpen(false);
  }

  function addRule(rule: AdvancedRule) {
    setDraft((prev) => {
      if (!prev) return prev;
      const newRule: AdvancedRule = {
        ...rule,
        id: crypto.randomUUID(),
        priority: prev.advancedRules.length + 1,
      };
      return { ...prev, advancedRules: [...prev.advancedRules, newRule] };
    });
    closeRuleEditor();
  }

  function updateRule(id: string, rule: AdvancedRule) {
    setDraft((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        advancedRules: prev.advancedRules.map((r) => (r.id === id ? { ...rule, id } : r)),
      };
    });
    closeRuleEditor();
  }

  function deleteRule(id: string) {
    setDraft((prev) => {
      if (!prev) return prev;
      const filtered = prev.advancedRules.filter((r) => r.id !== id);
      return {
        ...prev,
        advancedRules: filtered.map((r, i) => ({ ...r, priority: i + 1 })),
      };
    });
  }

  function toggleRule(id: string, enabled: boolean) {
    setDraft((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        advancedRules: prev.advancedRules.map((r) =>
          r.id === id ? { ...r, enabled } : r
        ),
      };
    });
  }

  function reorderRules(rules: AdvancedRule[]) {
    setDraft((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        advancedRules: rules.map((r, i) => ({ ...r, priority: i + 1 })),
      };
    });
  }

  const dirty = draft && savedDraft ? !draftsEqual(draft, savedDraft) : false;

  // Unsaved changes guard
  useEffect(() => {
    if (!dirty) return;
    function handleBeforeUnload(e: BeforeUnloadEvent) {
      e.preventDefault();
    }
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [dirty]);

  const errors = draft ? validate(draft) : {};

  return {
    settings,
    draft,
    busy,
    loading,
    message,
    activeTab,
    dirty,
    reloadRequired,
    errors,
    editingRule,
    editorOpen,
    save: () => void save(),
    load: () => void load(),
    restoreDefaults,
    discardChanges,
    includeRecoveryRule(rule) {
      // Only the newly persisted rule is shared with the checkout draft.
      const include = (prev: Draft | null) => !prev || prev.advancedRules.some(r => r.id === rule.id)
        ? prev : { ...prev, advancedRules: [...prev.advancedRules, rule as AdvancedRule] };
      setDraft(include);
      setSavedDraft(include);
      setSettings(prev => !prev || prev.advancedRules.some(r => r.id === rule.id)
        ? prev : { ...prev, advancedRules: [...prev.advancedRules, rule] });
    },
    patchDraft,
    patchTrigger,
    setActiveTab,
    openRuleEditor,
    closeRuleEditor,
    addRule,
    updateRule,
    deleteRule,
    toggleRule,
    reorderRules,
  };
}
