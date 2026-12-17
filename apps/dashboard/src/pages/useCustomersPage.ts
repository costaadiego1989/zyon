import { useEffect, useRef, useState } from "react";
import type { MerchantProfile } from "../api-client.js";
import { useApi } from "../hooks/useApi.js";
import type { CustomerQuery } from "../api/endpoints/customer.js";
import type { CustomerMetricsResponse } from "../api/endpoints/customer.js";
import { reportError } from "../lib/observability/error-reporter.js";
import { toCustomerRows, type CustomerRow } from "./customers-page.js";

export type CustomerKpis = {
  totalCustomers: number;
  newCustomersLast7Days: number;
  repeatRateLast7Days: number | null;
};

const CUSTOMER_METRICS_START = "1970-01-01";

export function customerMetricPeriods(now = new Date()): {
  allTime: { dateFrom: string; dateTo: string };
  last7Days: { dateFrom: string; dateTo: string };
} {
  const end = new Date(now);
  const start = new Date(now);
  start.setUTCDate(start.getUTCDate() - 6);
  return {
    allTime: { dateFrom: CUSTOMER_METRICS_START, dateTo: toIsoDate(end) },
    last7Days: { dateFrom: toIsoDate(start), dateTo: toIsoDate(end) },
  };
}

export function toCustomerKpis(
  allTime: CustomerMetricsResponse,
  last7Days: CustomerMetricsResponse
): CustomerKpis {
  return {
    totalCustomers: allTime.total_customers,
    newCustomersLast7Days: last7Days.new_customers,
    repeatRateLast7Days:
      last7Days.total_customers > 0 &&
      typeof last7Days.repeat_rate === "number" &&
      Number.isFinite(last7Days.repeat_rate) &&
      last7Days.repeat_rate >= 0 &&
      last7Days.repeat_rate <= 1
        ? last7Days.repeat_rate
        : null,
  };
}

const businessDay = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" });
function toIsoDate(value: Date): string {
  return businessDay.format(value);
}

const initial: CustomerQuery = {
  term: "",
  period: "all",
  from: "",
  to: "",
  sort: "lastSeen",
  dir: "desc",
};

export function useCustomersPage(props: {
  apiBaseUrl: string;
  me: MerchantProfile | null;
}) {
  const api = useApi();
  const shop = props.me?.id;
  const [query, setQuery] = useState(initial);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [revision, retry] = useState(0);
  const [metrics, setMetrics] = useState<CustomerKpis | null>(null);
  const [result, setResult] = useState<{
    rows: CustomerRow[];
    total: number;
    message?: string;
  }>();
  const [selectedCustomerId, select] = useState<string | null>(null);
  const [detailRevision, retryDetail] = useState(0);
  const [detail, setDetail] = useState<{ value?: unknown; error?: string }>();
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const generation = useRef(0);
  const invalid = Boolean(query.from && query.to && query.from > query.to);

  useEffect(() => {
    let active = true;
    setMetrics(null);
    if (shop) {
      const periods = customerMetricPeriods();
      const throughToday = ({dateFrom, dateTo}: {dateFrom: string; dateTo: string}) => ({
        dateFrom: dateFrom + "T00:00:00-03:00", dateTo: dateTo + "T23:59:59.999-03:00",
      });
      Promise.all([
        api.getCustomerMetrics(throughToday(periods.allTime)),
        api.getCustomerMetrics(throughToday(periods.last7Days)),
      ])
        .then(([all, recent]) => {
          if (active) setMetrics(toCustomerKpis(all, recent));
        })
        .catch((error) => {
          if (active)
            reportError({
              source: "customers.metrics",
              error,
              severity: "warning",
            });
        });
    }
    return () => {
      active = false;
    };
  }, [api, shop]);

  useEffect(() => {
    const current = ++generation.current;
    setResult(undefined);
    select(null);
    setExporting(false);
    setExportError("");
    if (!shop || invalid) return;
    const timer = setTimeout(
      () => {
        api
          .searchCustomers({ ...query, pageSize: String(pageSize) }, page)
          .then(({ data, total }) => {
            if (current !== generation.current) return;
            const last = Math.max(1, Math.ceil(total / pageSize));
            if (page > last) {
              setPage(last);
              return;
            }
            setResult({ rows: toCustomerRows(data), total });
          })
          .catch((error) => {
            if (current !== generation.current) return;
            reportError({
              source: "customers.load",
              error,
              severity: "warning",
            });
            setResult({
              rows: [],
              total: 0,
              message:
                "Não foi possível carregar os clientes. Tente novamente.",
            });
          });
      },
      query.term ? 250 : 0
    );
    return () => {
      generation.current++;
      clearTimeout(timer);
    };
  }, [api, shop, query, page, pageSize, revision, invalid]);

  useEffect(() => {
    let active = true;
    setDetail(undefined);
    if (shop && selectedCustomerId) {
      api
        .getDirectoryDetail(selectedCustomerId)
        .then((value) => {
          if (active) setDetail({ value });
        })
        .catch((error) => {
          if (!active) return;
          reportError({
            source: "customers.loadDetail",
            error,
            severity: "warning",
          });
          setDetail({
            error:
              "Não foi possível carregar o histórico deste cliente. Tente novamente.",
          });
        });
    }
    return () => {
      active = false;
    };
  }, [api, shop, selectedCustomerId, detailRevision]);

  async function exportCsv() {
    if (exporting || !result?.total || invalid) return;
    const current = generation.current;
    setExporting(true);
    setExportError("");
    try {
      const blob = await api.exportCustomers(query);
      if (current !== generation.current) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "clientes-" + new Date().toISOString().slice(0, 10) + ".csv";
      try {
        a.click();
      } finally {
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    } catch (error) {
      if (current !== generation.current) return;
      reportError({ source: "customers.export", error, severity: "warning" });
      setExportError("Não foi possível exportar os clientes. Tente novamente.");
    } finally {
      if (current === generation.current) setExporting(false);
    }
  }
  function update(change: Partial<CustomerQuery>) {
    setPage(1);
    setQuery((prev) => ({ ...prev, ...change }));
  }
  return {
    page,
    setPage,
    pageSize,
    setPageSize: (size: number) => { setPageSize(size); setPage(1); },
    metrics,
    rows: result?.rows ?? [],
    total: result?.total ?? 0,
    query,
    update,
    invalid,
    sortCol: query.sort,
    sortDir: query.dir,
    toggleSort: (sort: CustomerQuery["sort"]) =>
      update({
        sort,
        dir: query.sort === sort && query.dir === "asc" ? "desc" : "asc",
      }),
    message: result?.message,
    loading: !result && !invalid,
    reload: () => retry((n) => n + 1),
    selectedCustomerId,
    openCustomerDetail: select,
    closeCustomerDetail: () => select(null),
    customerDetail: detail?.value,
    loadingDetail: !detail,
    detailError: detail?.error ?? null,
    retryDetail: () => retryDetail((n) => n + 1),
    exportCsv,
    exporting,
    exportError,
  };
}
