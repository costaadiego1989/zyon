import type { ActiveJourneys, JourneyMetrics, JourneyOriginFilters, JourneySegment, SalesJourneyFunnel } from "@zyon/shared-types";
import { useEffect, useState, useCallback } from "react";
import { useApi } from "../../hooks/useApi.js";
import { reportError } from "../../hooks/useErrorReporter.js";

// ── Types ────────────────────────────────────────────────────────────────────

export type FunnelPeriod = "today" | "7d" | "30d" | "90d";
export type FunnelBreakdownDimension = "none" | "device" | "buyer_type" | "payment_method";
export type FunnelSource = "storefront" | "checkout";

export interface FunnelStep {
  name: string;
  label: string;
  count: number;
  percentage: number;
}

export interface FunnelTransition {
  from: string;
  to: string;
  rate: number;
  dropOff: number;
  avgTimeSeconds: number;
}

export interface FunnelBottleneck {
  step: string;
  dropOff: number;
  suggestion: string;
  /** Source module that explains the bottleneck (e.g. "intent-memory", "cart-recovery"). */
  source?: string;
  /** Actionable, context-aware insight keys produced by the AI modules. */
  insight?: FunnelInsight;
}

export interface FunnelInsight {
  /** Short headline for the insight (e.g. "Maior fricção em Cadastro"). */
  headline: string;
  /** Detailed multi-line explanation referencing AI module data. */
  detail: string;
  /** Suggested action the merchant can take. */
  action: string;
  /** Source module that produced the insight. */
  module: "intent-memory" | "cart-recovery" | "revenue-manager" | "rules-engine" | "shipping-engine" | "general";
}

export interface FunnelSegment {
  steps: FunnelStep[];
  overallConversion: number;
}

export interface FunnelPreviousPeriod {
  steps: FunnelStep[];
  overallConversion: number;
  totalSessions: number;
}

export interface FunnelData {
  steps: FunnelStep[];
  transitions: FunnelTransition[];
  bottleneck: FunnelBottleneck | null;
  period: { from: string; to: string };
  totalSessions: number;
  overallConversion: number;
  breakdowns?: Record<string, FunnelSegment>;
  previous?: FunnelPreviousPeriod;
}

/**
 * Steps that belong to the store journey context.
 * Store journey: session → product view → cart → registration/login flow.
 */
const STOREFRONT_CONTEXT_STEPS = new Set([
  "checkout_started",
  "product_viewed",
  "cart_viewed",
  "auth_phone_submitted",
  "auth_phone_verified",
  "auth_identity_confirmed",
  "auth_registration_completed",
  "login_completed",
]);

/**
 * Steps that belong to the checkout journey context.
 * Checkout journey: checkout start → shipping → coupon → payment → completion.
 */
const CHECKOUT_CONTEXT_STEPS = new Set([
  "checkout_started",
  "auth_completed",
  "shipping_calculated",
  "coupon_applied",
  "payment_method_selected",
  "order_completed",
  "payment_failed",
]);

function filterFunnelByContext(data: FunnelData, source: FunnelSource): FunnelData {
  const allowedSteps = source === "storefront" ? STOREFRONT_CONTEXT_STEPS : CHECKOUT_CONTEXT_STEPS;
  const steps = data.steps.filter((s) => allowedSteps.has(s.name));
  const stepNames = new Set(steps.map((s) => s.name));
  const transitions = data.transitions.filter((t) => stepNames.has(t.from) && stepNames.has(t.to));
  const bottleneck = data.bottleneck && stepNames.has(data.bottleneck.step) ? data.bottleneck : null;
  return { ...data, steps, transitions, bottleneck };
}

// ── Hook ─────────────────────────────────────────────────────────────────────

export function useHistoryReport(merchantId: string, selection: ReturnType<typeof useJourneyFunnelPage>) {
  const api = useApi();
  const { period, dateRange, breakdown, compareEnabled } = selection;
  const funnelSource = selection.checkout ? "checkout" : "storefront";
  const [revision, setRevision] = useState(0);
  const funnelKey = JSON.stringify([merchantId, funnelSource, period, dateRange, breakdown, compareEnabled, revision]);
  const [funnelState, setFunnelState] = useState<{
    key: string; data: FunnelData | null; loading: boolean; error: string | null;
  }>({ key: "", data: null, loading: true, error: null });
  // Keyed state hides the previous merchant/source immediately, before effects run.
  const current = funnelState.key === funnelKey ? funnelState : { data: null, loading: true, error: null };
  useEffect(() => {
    let cancelled = false;
    setFunnelState({ key: funnelKey, data: null, loading: true, error: null });
    const invalidRange = Boolean(dateRange.from) !== Boolean(dateRange.to)
      ? "Informe a data inicial e a data final."
      : dateRange.from > dateRange.to ? "A data final deve ser igual ou posterior à data inicial." : null;
    if (invalidRange) {
      setFunnelState({ key: funnelKey, data: null, loading: false, error: invalidRange });
      return;
    }
    const fetchFunnel = async () => {
      try {
        const params = { period, breakdown, compare: compareEnabled,
          ...(dateRange.from && dateRange.to ? dateRange : {}) };
        const json: FunnelData = funnelSource === "storefront"
          ? await api.getStorefrontFunnel(merchantId, params)
          : await api.getCheckoutFunnel(merchantId, params);
        if (!cancelled) setFunnelState({ key: funnelKey, data: filterFunnelByContext(json, funnelSource), loading: false, error: null });
      } catch (error) {
        if (cancelled) return;
        reportError({ source: "funnel.useFunnelPage.fetchFunnel", error, context: { merchantId, funnelSource, period } });
        setFunnelState({ key: funnelKey, data: null, loading: false, error: "Não foi possível carregar o funil. Tente novamente." });
      }
    };
    void fetchFunnel();
    return () => { cancelled = true; };
  }, [api, funnelKey, merchantId, funnelSource, period, breakdown, compareEnabled, dateRange.from, dateRange.to]);

  const refresh = useCallback(() => setRevision(value => value + 1), []);
  const data = current.data;
  const exportCsv = useCallback(() => {
    if (!data) return;
    const cell = (value: string | number) => '"' + String(value).replaceAll('"', '""') + '"';
    const header = "Etapa,Sessões,Conversão (%),Drop-off (%),Tempo médio (s)";
    const rows = data.steps.map(step => {
      const transition = data.transitions.find(t => t.from === step.name);
      return [step.label, step.count, step.percentage.toFixed(1),
        (transition?.dropOff ?? 0).toFixed(1), transition?.avgTimeSeconds ?? 0].map(cell).join(",");
    });
    const csv = [header, ...rows].join("\n");
    const url = URL.createObjectURL(new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = ["funil", merchantId, funnelSource, data.period.from.slice(0, 10), data.period.to.slice(0, 10)].join("-") + ".csv";
    link.click();
    URL.revokeObjectURL(url);
  }, [data, merchantId, funnelSource]);

  return { ...current, refresh, exportCsv };
}

type Reading<T> = { key: string; data: T | null; error: string | null };
const allChannels: JourneyOriginFilters = { channel: "all" };

export function useJourneyFunnelPage({ merchantId, media }: { merchantId: string; media: boolean }) {
  const api = useApi();
  const [period, setPeriod] = useState<FunnelPeriod>("7d");
  const [dateRange, setDateRange] = useState({ from: "", to: "" });
  const [breakdown, setBreakdown] = useState<FunnelBreakdownDimension>("none");
  const [compareEnabled, setCompareEnabled] = useState(false);
  const [checkout, setCheckout] = useState(false);
  const [revision, setRevision] = useState(0);
  const scope = JSON.stringify([merchantId, media]);
  const [selection, select] = useState<{ scope: string; origin: JourneyOriginFilters; page: number }>({
    scope, origin: allChannels, page: 1,
  });
  const { origin, page } = selection.scope === scope ? selection : { origin: allChannels, page: 1 };
  const setOrigin = (value: JourneyOriginFilters) => select({
    scope, origin: media ? value : { channel: value.channel }, page: 1,
  });
  const setActivePage = (page: number) => select({ scope, origin, page });
  const common = JSON.stringify([scope, origin, revision]);
  const key = JSON.stringify([common, period, dateRange, breakdown, compareEnabled]);
  const [liveRevision, reloadActivity] = useState(0);
  const activeKey = JSON.stringify([common, page, liveRevision]);
  const [history, setHistory] = useState<Reading<SalesJourneyFunnel>>();
  const [live, setLive] = useState<Reading<ActiveJourneys>>();
  const report = history?.key === key ? history.data : null;
  const error = history?.key === key ? history.error : null;
  const activity = live?.key === activeKey ? live.data : null;
  const activityError = live?.key === activeKey ? live.error : null;

  useEffect(() => {
    const invalid = Boolean(dateRange.from) !== Boolean(dateRange.to)
      ? "Informe a data inicial e a data final."
      : dateRange.from > dateRange.to ? "A data final deve ser igual ou posterior à data inicial." : null;
    if (invalid) {
      setHistory({ key, data: null, error: invalid });
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    const params = { ...origin, period, breakdown, compare: compareEnabled, ...(dateRange.from ? dateRange : {}) };
    setHistory(undefined);
    api.getSalesJourneyFunnel(merchantId, params, signal).then(data => {
      if (!signal.aborted) setHistory({ key, data, error: null });
    }).catch(() => {
      if (!signal.aborted) setHistory({ key, data: null, error: "Não foi possível carregar o funil. Tente novamente." });
    });
    return () => controller.abort();
  }, [api, merchantId, key, origin, period, dateRange, breakdown, compareEnabled]);

  useEffect(() => {
    let controller: AbortController;
    const load = () => {
      controller?.abort();
      controller = new AbortController();
      const { signal } = controller;
      api.listActiveJourneys(merchantId, { ...origin, page, pageSize: 10 }, signal).then(data => {
        if (!signal.aborted) setLive({ key: activeKey, data, error: null });
      }).catch(() => {
        if (!signal.aborted) setLive({ key: activeKey, data: null, error: "Não foi possível atualizar as sessões recentes." });
      });
    };
    setLive(undefined);
    load();
    const timer = setInterval(load, 30_000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [api, merchantId, activeKey, origin, page]);

  const view = (segment: JourneySegment): JourneyMetrics => checkout ? segment.checkout : segment;
  const metrics = report ? view(report) : null;
  const previous = report?.previous ? view(report.previous) : null;
  const groups = Object.fromEntries(Object.entries(report?.breakdowns ?? {}).map(([name, group]) => [name, view(group)]));
  const exportCsv = () => {
    if (!report || !metrics) return;
    const cell = (value: string | number | null | undefined) => {
      const raw = String(value ?? "");
      return '"' + (/^[=+@-]/.test(raw) ? "'" : "") + raw.replaceAll('"', '""') + '"';
    };
    const rows = metrics.steps.map(step => {
      const next = metrics.transitions.find(t => t.from === step.name);
      return [step.label, step.count, step.percentage?.toFixed(1), next?.dropOff?.toFixed(1),
        next?.avgTimeSeconds, origin.channel, origin.campaignId, origin.adId,
        report.period.from, report.period.to, metrics.conversionPercent?.toFixed(1),
        metrics.convertedJourneys, metrics.paidOrders].map(cell).join(",");
    });
    const header = "Etapa,Jornadas,Participação (%),Sem avanço (%),Tempo médio (s),Canal,Campanha,Anúncio,Início,Fim,Conversão em 7 dias (%),Jornadas convertidas,Pedidos pagos";
    const url = URL.createObjectURL(new Blob(["\uFEFF" + [header, ...rows].join("\n")], { type: "text/csv;charset=utf-8;" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = ["funil", checkout ? "checkout" : "jornadas", report.period.from.slice(0, 10)].join("-") + ".csv";
    link.click();
    URL.revokeObjectURL(url);
  };
  return {
    period, setPeriod, dateRange, setDateRange, breakdown, setBreakdown, compareEnabled, setCompareEnabled,
    checkout, setCheckout, origin, setOrigin, origins: media ? report?.origins : undefined,
    metrics, previous, groups, report, error, loading: !report && !error,
    activity, activityError, setActivePage, refreshActivity: () => reloadActivity(value => value + 1),
    refresh: () => setRevision(value => value + 1), exportCsv,
  };
}
