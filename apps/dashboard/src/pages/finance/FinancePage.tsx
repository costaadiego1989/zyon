import { FinanceInsights } from "./FinanceInsights.js";
import {CommissionReport} from "../sales-rotation/CommissionReport.js";
import { ArrowDownRight, ArrowLeftRight, ArrowUpRight, BarChart3, ChartNoAxesCombined, CheckCircle2, Download, FileSpreadsheet, Landmark, LayoutDashboard, ListFilter, LoaderCircle, ReceiptText, RefreshCw, RotateCcw, ShoppingBag, Undo2, WalletCards } from "lucide-react";
import { paymentMethodLabel } from "./payment-method-label.js";
import { PageHeader } from "../../components/PageHeader.js";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  createDashboardApi,
  type FinanceSummary,
  type FinanceMerchantPayouts,
  type FinanceTransaction,
  type FinanceTransactionKind,
  type FinanceTransactionsPage,
  type MerchantProfile,
  type PaymentAllocationHistory,
} from "../../api-client.js";
import { DashboardHttpError } from "../../api/http/error.js";
import { Button } from "../../components/Button.js";
import { DataPanel } from "../../components/DataPanel.js";
import { FilterSelect, FilterToolbar } from "../../components/FilterToolbar.js";
import { PageLoader } from "../../components/PageLoader.js";
import { Modal } from "../../components/Modal.js";
import { EmptyState } from "../../components/EmptyState.js";
import { TabBar } from "../../components/TabBar.js";
import { showToast } from "../../components/Toast.js";

import { PeriodFilter } from "../../components/PeriodFilter.js";
import { StatCard, StatCardGroup } from "../overview/components/StatCard.js";
import "./finance-page.css";

type FinanceTab = "commissions" | "overview" | "transactions" | "reports";
type RangePreset = "today" | "7d" | "15d" | "30d" | "custom";
type TransactionFilter = "all" | FinanceTransactionKind;

const PAGE_SIZE = 25;
const MAIN_TABS = [
  { key: "overview", label: "Visão geral", icon: <LayoutDashboard size={16} /> },
  { key: "transactions", label: "Transações", icon: <ArrowLeftRight size={16} /> },
  { key: "commissions", label: "Comissões", icon: <WalletCards size={16} /> },
  { key: "reports", label: "Relatórios", icon: <ChartNoAxesCombined size={16} /> },
];
export const PERIOD_TABS = [
  { key: "today", label: "Hoje" },
  { key: "7d", label: "Últimos 7 dias" },
  { key: "15d", label: "Últimos 15 dias" },
  { key: "30d", label: "Últimos 30 dias" },
  { key: "custom", label: "Personalizado" },
];

export function FinancePage({ apiBaseUrl, me }: { apiBaseUrl: string; me: MerchantProfile | null }) {
  const api = useMemo(() => createDashboardApi({ baseUrl: apiBaseUrl }), [apiBaseUrl]);
  const initialRange = useMemo(() => rangeFor("30d"), []);
  const [refreshSales,setRefreshSales]=useState(0);
  const [tab, setTab] = useState<FinanceTab>("overview");
  const [preset, setPreset] = useState<RangePreset>("30d");
  const [from, setFrom] = useState(initialRange.from);
  const [to, setTo] = useState(initialRange.to);
  const [summary, setSummary] = useState<FinanceSummary | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(true);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [payouts, setPayouts] = useState<FinanceMerchantPayouts | null>(null);
  const [payoutsLoading, setPayoutsLoading] = useState(true);
  const [payoutsError, setPayoutsError] = useState<string | null>(null);
  const [transactions, setTransactions] = useState<FinanceTransactionsPage | null>(null);
  const [transactionsLoading, setTransactionsLoading] = useState(false);
  const [transactionsError, setTransactionsError] = useState<string | null>(null);
  const [transactionFilter, setTransactionFilter] = useState<TransactionFilter>("all");
  const [method, setMethod] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<FinanceTransaction | null>(null);
  const [allocationHistory, setAllocationHistory] = useState<PaymentAllocationHistory | null>(null);
  const [allocationHistoryLoading, setAllocationHistoryLoading] = useState(false);
  const [allocationHistoryError, setAllocationHistoryError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [historyReload, setHistoryReload] = useState(0);
  const summaryRequest = useRef(0);
  const transactionsRequest = useRef(0);
  const exportingRef = useRef(false);
  const validPeriod = Boolean(from && to && from <= to);

  const period = useMemo(() => ({ from, to }), [from, to]);
  const loadSummary = useCallback(async () => {
    const request = ++summaryRequest.current;
    if (!validPeriod) { setSummaryLoading(false); return; }
    setSummaryLoading(true);
    setSummaryError(null);
    try {
      const result = await api.getFinanceSummary(period);
      if (request === summaryRequest.current) setSummary(result);
    } catch (caught) {
      if (request === summaryRequest.current) setSummaryError(displayError(caught, "Não foi possível carregar os dados financeiros."));
    } finally {
      if (request === summaryRequest.current) setSummaryLoading(false);
    }
  }, [api, period, validPeriod]);
  const loadTransactions = useCallback(async () => {
    const request = ++transactionsRequest.current;
    if (!validPeriod) { setTransactionsLoading(false); return; }
    setTransactionsLoading(true);
    setTransactionsError(null);
    try {
      const result = await api.getFinanceTransactions({
        ...period,
        page,
        limit: PAGE_SIZE,
        type: transactionFilter,
        method: method || undefined,
        q: search || undefined,
      });
      if (request === transactionsRequest.current) setTransactions(result);
    } catch (caught) {
      if (request === transactionsRequest.current) setTransactionsError(displayError(caught, "Não foi possível carregar as transações."));
    } finally {
      if (request === transactionsRequest.current) setTransactionsLoading(false);
    }
  }, [api, method, page, period, search, transactionFilter, validPeriod]);
  const loadPayouts = useCallback(async () => {
    setPayoutsLoading(true);
    setPayoutsError(null);
    try {
      setPayouts(await api.getMerchantPayouts());
    } catch (caught) {
      setPayoutsError(displayError(caught, "Não foi possível carregar os repasses."));
    } finally {
      setPayoutsLoading(false);
    }
  }, [api]);

  useEffect(() => { void loadSummary(); }, [loadSummary]);
  useEffect(() => { void loadPayouts(); }, [loadPayouts]);
  useEffect(() => { if (tab !== "transactions") return; setTransactionsLoading(true); const timer = setTimeout(() => void loadTransactions(), 250); return () => { clearTimeout(timer); transactionsRequest.current += 1; }; }, [loadTransactions, tab]);
  useEffect(() => {
    const paymentIntentId = selected?.kind === "sale" ? selected.payment_intent_id : null;
    if (!paymentIntentId) {
      setAllocationHistory(null);
      setAllocationHistoryError(null);
      setAllocationHistoryLoading(false);
      return;
    }
    let active = true;
    setAllocationHistory(null);
    setAllocationHistoryError(null);
    setAllocationHistoryLoading(true);
    void api.getPaymentAllocationHistory(paymentIntentId)
      .then((history) => { if (active) setAllocationHistory(history); })
      .catch((caught) => { if (active) setAllocationHistoryError(displayError(caught, "Não foi possível carregar o histórico de alocação.")); })
      .finally(() => { if (active) setAllocationHistoryLoading(false); });
    return () => { active = false; };
  }, [api, selected, historyReload]);

  const applyPreset = (next: RangePreset) => {
    setPreset(next);
    if (next === "custom") return;
    const range = rangeFor(next);
    setFrom(range.from);
    setTo(range.to);
    setPage(1);
  };
  const editDate = (field: "from" | "to", value: string) => {
    setPreset("custom");
    field === "from" ? setFrom(value) : setTo(value);
    setPage(1);
  };
  const availableMethods = useMemo(
    () => summary?.payment_methods.map((entry) => ({ value: entry.method, label: entry.method })) ?? [],
    [summary],
  );
  const downloadCsv = async () => {
    if (exportingRef.current || !validPeriod) return;
    exportingRef.current = true; setExportError(null); setExporting(true);
    try {
      const response = await api.getFinanceCsv({
        ...period,
        type: transactionFilter,
        method: method || undefined,
        q: search || undefined,
      });
      if (!response.ok) throw new DashboardHttpError(response.status, await response.text());
      const blob = await response.blob();
      const href = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = href;
      link.download = `financeiro-${from}-${to}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(href);
      showToast("success", "Relatório CSV baixado.");
    } catch (caught) {
      setExportError(displayError(caught, "Não foi possível gerar o relatório. Tente novamente."));
    } finally {
      exportingRef.current = false; setExporting(false);
    }
  };
  const periodFilter = (
    <PeriodFilter
      presets={PERIOD_TABS}
      active={preset}
      onPreset={(next) => applyPreset(next as RangePreset)}
      from={from}
      to={to}
      onDate={editDate}
      action={<Button variant="outline" onClick={() => { if(tab==="commissions"){setRefreshSales(v=>v+1);return} void loadSummary(); void loadPayouts(); if (tab === "transactions") void loadTransactions(); }} disabled={summaryLoading || payoutsLoading || transactionsLoading}><RefreshCw size={14} /> Atualizar</Button>}
    />
  );

  if (!me) return null;
  return (
    <div className="page-container finance-page">
      <PageHeader title="Financeiro" description="Acompanhe o valor bruto dos pedidos concluídos e os reembolsos confirmados. Saldo e repasses dependem da conciliação do provedor." actions={tab==="commissions"?null:<>
<Button variant="outline" size="sm" onClick={() => void downloadCsv()} disabled={exporting || !validPeriod}>
          {exporting ? <LoaderCircle size={14} /> : <Download size={14} />} Exportar CSV
        </Button>
</>} />

      <div className="finance-page__tabs">
        <TabBar tabs={MAIN_TABS} activeTab={tab} onTabChange={(next) => setTab(next as FinanceTab)} />
        {summary?.period ? <PeriodLabel period={summary.period} /> : null}
      </div>
      {exportError && <div className="panel-error" role="alert">{exportError}</div>}
      {!validPeriod && <div className="panel-error" role="alert">Informe a data inicial e a data final. A data final deve ser igual ou posterior à inicial.</div>}
      {tab==="commissions"&&periodFilter}
      {tab==="commissions" && validPeriod && <CommissionReport key={JSON.stringify([me.id,from,to])} base={apiBaseUrl} merchantId={me.id} from={from} to={to} refresh={refreshSales}/>}
      {tab!=="commissions" && summaryError ? <ErrorPanel message={summaryError} onRetry={loadSummary} /> : null}
      {tab!=="commissions"&&(tab !== "overview" || !validPeriod || summaryError) ? periodFilter : null}
      {tab === "overview" && validPeriod && !summaryError && (summaryLoading ? <PageLoader /> : summary ? <Overview summary={summary} payouts={payouts} payoutsLoading={payoutsLoading} payoutsError={payoutsError} onTransactions={() => setTab("transactions")} onRetryPayouts={loadPayouts} periodFilter={periodFilter} /> : null)}
      {tab === "transactions" && validPeriod && <Transactions summary={summary} loading={transactionsLoading} error={transactionsError} result={transactions} type={transactionFilter} onType={(value) => { setTransactionFilter(value); setPage(1); }} method={method} onMethod={(value) => { setMethod(value); setPage(1); }} methods={availableMethods} search={search} onSearch={(value) => { setSearch(value); setPage(1); }} onPage={setPage} onRetry={loadTransactions} onSelect={setSelected} onClear={() => { setSearch(""); setMethod(""); setTransactionFilter("all"); setPage(1); }} />}
      {tab === "reports" && <Reports period={validPeriod ? { from, to, time_zone: summary?.period.time_zone ?? "America/Sao_Paulo" } : undefined} exporting={exporting || !validPeriod} onExport={downloadCsv} />}
      <Modal isOpen={Boolean(selected)} title={selected?.kind === "refund" ? "Reembolso confirmado" : "Pedido concluído"} subtitle="Confira a movimentação e os registros do provedor." presentation="center" size="lg" onClose={() => setSelected(null)} footer={<Button variant="outline" onClick={() => setSelected(null)}>Fechar</Button>}>{selected ? <TransactionDetails transaction={selected} allocationHistory={allocationHistory} allocationHistoryLoading={allocationHistoryLoading} allocationHistoryError={allocationHistoryError} onRetryHistory={() => setHistoryReload(current => current + 1)} /> : null}</Modal>
    </div>
  );
}

function Overview({ summary, payouts, payoutsLoading, payoutsError, onTransactions, onRetryPayouts, periodFilter }: { summary: FinanceSummary; payouts: FinanceMerchantPayouts | null; payoutsLoading: boolean; payoutsError: string | null; onTransactions: () => void; onRetryPayouts: () => Promise<void>; periodFilter: React.ReactNode }) {
  const { metrics } = summary;
  return <div style={{ display: "flex", flexDirection: "column", gap: "var(--page-section-gap, 24px)" }}>
    <StatCardGroup primary>
      <StatCard primary icon={<WalletCards size={18} />} label="Pedidos concluídos (bruto)" value={formatBrl(metrics.completed_orders_gross_brl)} note="Não representa saldo liquidado ou repasse" />
      <StatCard icon={<ReceiptText size={16} />} label="Pedidos concluídos" value={formatInteger(metrics.completed_orders)} note="No período selecionado" />
      <StatCard icon={<BarChart3 size={16} />} label="Ticket médio do pedido" value={formatBrl(metrics.average_completed_order_value_brl)} note="Total bruto por pedido concluído" />
      <StatCard accent="var(--color-error)" icon={<RotateCcw size={16} />} label="Reembolsos confirmados" value={formatBrl(metrics.refunds_confirmed_brl)} note="Processados pelo provedor" />
    </StatCardGroup>
    {periodFilter}
    <FinanceInsights summary={summary} />
    <p style={{ margin: 0, padding: "12px 14px", borderRadius: 10, background: "var(--color-brand-subtle)", border: "1px solid var(--color-brand-ring)", color: "var(--color-text-muted)", font: "12.5px/1.55 var(--font-sans)" }}><Landmark size={15} style={{ verticalAlign: "-3px", marginRight: 7, color: "var(--color-brand)" }} />{summary.scope_note}</p>
    <PayoutTimeline payouts={payouts} loading={payoutsLoading} error={payoutsError} onRetry={onRetryPayouts} />
    <div className="finance-page__columns">
      <section className="panel" style={{ padding: 0, overflow: "hidden" }}><PanelHeader eyebrow="Evolução" title="Pedidos concluídos e reembolsos" note="Valores brutos em reais" /><RevenueChart points={summary.series} /></section>
      <section className="panel" style={{ padding: 0, overflow: "hidden" }}><PanelHeader eyebrow="Pagamentos" title="Pedidos por meio de pagamento" /><PaymentMethods items={summary.payment_methods} /></section>
    </div>
    <section className="panel" style={{ padding: 0, overflow: "hidden" }}>
      <PanelHeader eyebrow="Conferência" title="Cada valor pode ser conferido" trailing={<Button variant="outline" size="sm" onClick={onTransactions}>Ver transações</Button>} />
      <div className="finance-page__explainers">
        <Explainer icon={<CheckCircle2 size={16} />} title="Pedidos concluídos" text="Cada pedido aparece uma vez no relatório, com o total bruto registrado na compra." />
        <Explainer icon={<RotateCcw size={16} />} title="Reembolsos separados" text="Reembolsos parciais e totais entram somente após a confirmação do provedor." />
        <Explainer icon={<Landmark size={16} />} title="Conciliação necessária" text="Saldo liquidado, taxas do provedor e repasses confirmados só entram após a conciliação." />
      </div>
    </section>
  </div>;
}

function PayoutTimeline({ payouts, loading, error, onRetry }: { payouts: FinanceMerchantPayouts | null; loading: boolean; error: string | null; onRetry: () => Promise<void> }) {
  return <section className="panel" style={{ padding: 0, overflow: "hidden" }}>
    <PanelHeader eyebrow="Repasses" title="Agenda de repasses" note="Situação do valor líquido da sua loja" />
    {loading ? <PageLoader /> : error ? <div style={{ padding: "0 20px 20px" }}><ErrorPanel message={error} onRetry={onRetry} /></div> : payouts?.items.length ? <div style={{ overflowX: "auto" }}>
      <p style={{ margin: "0 20px", padding: "0 0 14px", color: "var(--color-text-faint)", font: "12px/1.5 var(--font-sans)" }}>{payouts.scope_note}</p>
      <table style={{ width: "100%", minWidth: 760, borderCollapse: "collapse" }}><caption className="sr-only">Agenda de repasses da loja</caption><thead><tr>{["Valor líquido", "Elegível em", "Situação", "Provedor", "Confirmação"].map(label => <th key={label} style={tableHeaderStyle}>{label}</th>)}</tr></thead><tbody>{payouts.items.map(payout => <tr key={payout.id}><td style={{ ...tableCellStyle, color: "var(--color-text)", font: "700 13px var(--font-mono)" }}>{formatBrl(payout.amount_brl)}</td><td style={tableCellStyle}>{payout.eligible_at ? formatDateTime(payout.eligible_at) : "A definir"}</td><td style={tableCellStyle}><PayoutStatus status={payout.status} /></td><td style={tableCellStyle}>{payout.provider}</td><td style={tableCellStyle}>{payout.confirmed_at ? formatDateTime(payout.confirmed_at) : payout.failure_code ? "Ação necessária" : "Aguardando confirmação"}</td></tr>)}</tbody></table>
    </div> : <div style={{ padding: "0 20px 20px", color: "var(--color-text-faint)", font: "13px/1.55 var(--font-sans)" }}>Não há repasses com retenção nesta conta. Quando essa modalidade estiver ativa, cada pagamento aparecerá aqui.</div>}
  </section>;
}

function PayoutStatus({ status }: { status: string }) {
  const current = status.toLowerCase();
  const labels: Record<string, string> = { held: "Em período de estorno", payout_ready: "Preparando repasse", payout_submitted: "Transferência enviada", released: "Repasse confirmado", payout_failed: "Ação necessária", refunded: "Reembolsado", refund_reversal_required: "Estorno a recuperar", chargebacked: "Contestação", chargeback_debt: "Contestação a recuperar" };
  const color = current === "released" ? "var(--color-success)" : ["payout_failed", "refund_reversal_required", "chargebacked", "chargeback_debt"].includes(current) ? "var(--color-error)" : "var(--color-brand)";
  const background = current === "released" ? "var(--color-success-bg)" : ["payout_failed", "refund_reversal_required", "chargebacked", "chargeback_debt"].includes(current) ? "var(--color-error-bg)" : "var(--color-brand-subtle)";
  return <span style={{ display: "inline-flex", minHeight: 23, alignItems: "center", padding: "0 8px", borderRadius: 999, color, background, font: "600 12px var(--font-sans)" }}>{labels[current] ?? status}</span>;
}

function Transactions(props: { summary: FinanceSummary | null; loading: boolean; error: string | null; result: FinanceTransactionsPage | null; type: TransactionFilter; onType: (value: TransactionFilter) => void; method: string; onMethod: (value: string) => void; methods: Array<{ value: string; label: string }>; search: string; onSearch: (value: string) => void; onPage: (page: number) => void; onRetry: () => Promise<void>; onSelect: (transaction: FinanceTransaction) => void; onClear: () => void }) {
  return <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
    <section className="panel" style={{ padding: 0, overflow: "hidden" }}><FilterToolbar tabs={[{ key: "all", label: "Todas", icon: <ListFilter size={16} /> }, { key: "sale", label: "Pedidos", icon: <ShoppingBag size={16} /> }, { key: "refund", label: "Reembolsos", icon: <Undo2 size={16} /> }]} activeTab={props.type} onTabChange={(next) => props.onType(next as TransactionFilter)} search={props.search} onSearchChange={props.onSearch} searchPlaceholder="Buscar pedido ou método..." extra={<FilterSelect value={props.method} onChange={props.onMethod} placeholder="Todos os métodos" width={190} options={props.methods} />} /></section>
    {props.error ? <ErrorPanel message={props.error} onRetry={props.onRetry} /> : null}
    <DataPanel title="Movimentações financeiras" trailing={props.result ? <span style={{ color: "var(--color-text-faint)", font: "12px var(--font-sans)" }}>{props.result.total} registro{props.result.total === 1 ? "" : "s"}</span> : undefined} page={props.result?.page ?? 1} pageSize={props.result?.limit ?? PAGE_SIZE} total={props.error || props.loading ? 0 : props.result?.total ?? 0} onPageChange={props.onPage} isEmpty={!props.loading && !props.error && Boolean(props.result) && props.result?.items.length === 0} empty={{ icon: ReceiptText, title: "Nenhuma movimentação neste período", description: props.search || props.method || props.type !== "all" ? "Altere a busca, o tipo ou o método para encontrar a movimentação." : "Quando houver pedidos concluídos ou reembolsos confirmados, eles aparecerão aqui.", action: props.search || props.method || props.type !== "all" ? <Button variant="outline" onClick={props.onClear}>Limpar filtros</Button> : undefined }}>
      {props.loading ? <PageLoader /> : props.error ? null : <div style={{ overflowX: "auto" }}><table style={{ width: "100%", minWidth: 760, borderCollapse: "collapse" }}><caption className="sr-only">Movimentações financeiras da loja</caption><thead><tr>{["Data", "Tipo", "Pedido", "Método", "Situação", "Valor"].map((label) => <th key={label} style={tableHeaderStyle}>{label}</th>)}</tr></thead><tbody>{props.result?.items.map((transaction) => <TransactionRow key={transaction.id} transaction={transaction} onClick={() => props.onSelect(transaction)} />)}</tbody></table></div>}
    </DataPanel>
  </div>;
}

function Reports({ period, exporting, onExport }: { period?: { from: string; to: string; time_zone: string }; exporting: boolean; onExport: () => Promise<void> }) {
  return <div className="finance-page__columns">
    <section className="panel" style={{ padding: 0, overflow: "hidden" }}><PanelHeader eyebrow="Relatório disponível" title="Pedidos e reembolsos" trailing={<FileSpreadsheet size={20} color="var(--color-brand)" />} /><div style={{ padding: "0 20px 22px" }}><p style={{ margin: "0 0 16px", color: "var(--color-text-muted)", font: "13px/1.6 var(--font-sans)", maxWidth: 560 }}>Baixe os valores brutos dos pedidos concluídos e os reembolsos confirmados do período. O arquivo não é um extrato de saldo liquidado ou de repasses.</p><Button variant="primary" onClick={() => void onExport()} disabled={exporting}>{exporting ? <LoaderCircle size={15} /> : <Download size={15} />}{exporting ? "Gerando relatório..." : "Baixar CSV"}</Button></div></section>
    <section className="panel" style={{ padding: 20 }}><span style={kickerStyle}>Conteúdo do arquivo</span><div style={{ display: "grid", gap: 12, marginTop: 14 }}><ReportDetail label="Período" value={period ? `${formatDateOnly(period.from)} até ${formatDateOnly(period.to)}` : "Carregando..."} /><ReportDetail label="Fuso" value={period?.time_zone ?? "America/Sao_Paulo"} /><ReportDetail label="Moeda" value="BRL (R$)" /><ReportDetail label="Cobertura" value="Pedidos concluídos (bruto) e reembolsos confirmados" /><ReportDetail label="Não incluído" value="Saldo liquidado, taxa do provedor e repasse confirmado" /></div></section>
  </div>;
}

function PanelHeader({ eyebrow, title, note, trailing }: { eyebrow: string; title: string; note?: string; trailing?: React.ReactNode }) { return <div className="finance-page__panel-header" style={panelHeaderStyle}><div><span style={kickerStyle}>{eyebrow}</span><h2 style={panelTitleStyle}>{title}</h2></div>{trailing ?? (note ? <span style={{ font: "12px var(--font-sans)", color: "var(--color-text-faint)" }}>{note}</span> : null)}</div>; }
function RevenueChart({ points }: { points: FinanceSummary["series"] }) { if (points.length === 0) return <EmptyChart />; const width = 760; const height = 240; const pad = { top: 20, right: 20, bottom: 32, left: 52 }; const max = Math.max(...points.flatMap((point) => [point.completed_orders_gross_brl, point.refunds_brl]), 1); const x = (index: number) => pad.left + (points.length === 1 ? 0.5 : index / (points.length - 1)) * (width - pad.left - pad.right); const y = (value: number) => height - pad.bottom - (value / max) * (height - pad.top - pad.bottom); const pathFor = (read: (point: FinanceSummary["series"][number]) => number) => points.map((point, index) => `${index === 0 ? "M" : "L"}${x(index)},${y(read(point))}`).join(" "); return <div style={{ padding: "8px 18px 16px" }}><svg viewBox={`0 0 ${width} ${height}`} width="100%" height={240} role="img" aria-label="Evolução de pedidos concluídos e reembolsos no período">{[0, .5, 1].map((factor) => <g key={factor}><line x1={pad.left} x2={width - pad.right} y1={y(max * factor)} y2={y(max * factor)} stroke="var(--color-border)" strokeDasharray="4 6" /><text x={pad.left - 9} y={y(max * factor) + 4} textAnchor="end" fill="var(--color-text-faint)" fontSize="10" fontFamily="var(--font-mono)">{formatCompactBrl(max * factor)}</text></g>)}{points.map((point, index) => <circle key={`sale-${point.date}`} cx={x(index)} cy={y(point.completed_orders_gross_brl)} r="4" fill="var(--color-brand)"><title>{`${point.date}: ${formatBrl(point.completed_orders_gross_brl)} em pedidos concluídos`}</title></circle>)}{points.filter(point => point.refunds_brl > 0).map(point => <circle key={`refund-${point.date}`} cx={x(points.indexOf(point))} cy={y(point.refunds_brl)} r="4" fill="var(--color-error)"><title>{`${point.date}: ${formatBrl(point.refunds_brl)} em reembolsos`}</title></circle>)}<path d={pathFor((point) => point.completed_orders_gross_brl)} fill="none" stroke="var(--color-brand)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />{points.some((point) => point.refunds_brl > 0) ? <path d={pathFor((point) => point.refunds_brl)} fill="none" stroke="var(--color-error)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /> : null}{points.map((point, index) => <text key={point.date} x={x(index)} y={height - 10} textAnchor="middle" fill="var(--color-text-faint)" fontSize="10" fontFamily="var(--font-mono)">{shortDate(point.date)}</text>)}</svg><div style={{ display: "flex", gap: 16, padding: "0 4px", color: "var(--color-text-muted)", font: "11px var(--font-sans)" }}><Legend color="var(--color-brand)" label="Pedidos concluídos (bruto)" /><Legend color="var(--color-error)" label="Reembolsos" /></div></div>; }
function PaymentMethods({ items }: { items: FinanceSummary["payment_methods"] }) { if (items.length === 0) return <EmptyChart message="Os métodos aparecem depois dos primeiros pedidos concluídos." />; const total = items.reduce((sum, item) => sum + item.completed_orders_gross_brl, 0) || 1; return <div style={{ padding: "0 20px 20px", display: "grid", gap: 14 }}>{items.map((item) => <div key={item.method}><div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 10, marginBottom: 7 }}><span style={{ color: "var(--color-text)", font: "600 13px var(--font-sans)" }}>{item.method}</span><span style={{ color: "var(--color-text-muted)", font: "12px var(--font-mono)" }}>{formatBrl(item.completed_orders_gross_brl)} · {item.orders} pedido{item.orders === 1 ? "" : "s"}</span></div><div style={{ height: 6, borderRadius: 99, background: "var(--surface-3)", overflow: "hidden" }}><div style={{ height: "100%", width: `${Math.max(3, (item.completed_orders_gross_brl / total) * 100)}%`, borderRadius: "inherit", background: "var(--color-brand)" }} /></div></div>)}</div>; }
function TransactionRow({ transaction, onClick }: { transaction: FinanceTransaction; onClick: () => void }) { const refund = transaction.kind === "refund"; return <tr onClick={onClick} style={{ cursor: "pointer" }} tabIndex={0} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onClick(); } }}><td style={tableCellStyle}>{formatDateTime(transaction.occurred_at)}</td><td style={tableCellStyle}><MovementBadge kind={transaction.kind} /></td><td style={{ ...tableCellStyle, color: "var(--color-text)", fontWeight: 600 }}>{transaction.order_reference}</td><td style={tableCellStyle}>{paymentMethodLabel(transaction.payment_method)}</td><td style={tableCellStyle}><StatusBadge kind={transaction.kind} status={transaction.status} /></td><td style={{ ...tableCellStyle, color: refund ? "var(--color-error)" : "var(--color-brand)", textAlign: "right", font: "700 13px var(--font-mono)" }}>{refund ? "−" : "+"}{formatBrl(Math.abs(transaction.amount_brl))}</td></tr>; }
function TransactionDetails({ transaction, allocationHistory, allocationHistoryLoading, allocationHistoryError, onRetryHistory }: { transaction: FinanceTransaction; allocationHistory: PaymentAllocationHistory | null; allocationHistoryLoading: boolean; allocationHistoryError: string | null; onRetryHistory: () => void }) { const refund = transaction.kind === "refund"; const canShowAllocationHistory = !refund && Boolean(transaction.payment_intent_id); return <div style={{ display: "grid", gap: 18 }}><div style={{ padding: 16, borderRadius: 10, border: "1px solid var(--color-border)", background: "var(--surface-2)" }}><span style={kickerStyle}>{refund ? "Reembolso confirmado" : "Total bruto do pedido"}</span><strong style={{ display: "block", marginTop: 10, color: refund ? "var(--color-error)" : "var(--color-brand)", font: "700 29px var(--font-mono)" }}>{refund ? "−" : "+"}{formatBrl(Math.abs(transaction.amount_brl))}</strong></div><div style={{ display: "grid", gap: 14 }}><Detail label="Data" value={formatDateTime(transaction.occurred_at)} /><Detail label="Pedido" value={transaction.order_reference} /><Detail label="Método" value={paymentMethodLabel(transaction.payment_method)} /><Detail label="Situação" value={<StatusBadge kind={transaction.kind} status={transaction.status} />} /><Detail label="Referência do pagamento" value={transaction.payment_intent_id ?? "Não informado"} mono /></div><p style={{ margin: 0, padding: 12, borderRadius: 9, background: "var(--surface-2)", color: "var(--color-text-faint)", font: "12px/1.55 var(--font-sans)" }}>{refund ? "O valor foi incluído após a confirmação do reembolso pelo provedor." : "O valor corresponde ao total bruto registrado no pedido concluído; não é saldo liquidado nem repasse confirmado."}</p>{canShowAllocationHistory ? <AllocationHistory history={allocationHistory} loading={allocationHistoryLoading} error={allocationHistoryError} onRetry={onRetryHistory} /> : null}</div>; }
function AllocationHistory({ history, loading, error, onRetry }: { history: PaymentAllocationHistory | null; loading: boolean; error: string | null; onRetry: () => void }) { return <section aria-label="Histórico de alocação do pagamento" style={{ display: "grid", gap: 10, paddingTop: 2 }}><div><span style={kickerStyle}>Histórico de divisão do pagamento</span><p style={{ margin: "6px 0 0", color: "var(--color-text-faint)", font: "12px/1.5 var(--font-sans)" }}>Plano de divisão e observações do provedor. O repasse só aparece confirmado com o recibo de transferência do provedor.</p></div>{loading ? <div role="status" style={{ display: "flex", alignItems: "center", gap: 8, color: "var(--color-text-muted)", font: "12px var(--font-sans)" }}><LoaderCircle size={14} /> Carregando histórico...</div> : null}{error ? <div role="alert" style={{ padding: "10px 12px", borderRadius: 9, background: "var(--color-error-bg)", color: "var(--color-error)", font: "12px/1.5 var(--font-sans)" }}>{error}<Button variant="outline" size="sm" onClick={onRetry}>Tentar novamente</Button></div> : null}{history ? <><p style={{ margin: 0, padding: 10, borderRadius: 9, background: "var(--surface-2)", color: "var(--color-text-faint)", font: "11.5px/1.5 var(--font-sans)" }}>{history.scope_note}</p>{history.snapshots.length === 0 ? <p style={{ margin: 0, color: "var(--color-text-faint)", font: "12px var(--font-sans)" }}>Ainda não há observações do provedor para este pagamento.</p> : history.snapshots.map((snapshot) => <AllocationSnapshot key={`${snapshot.kind}-${snapshot.sequence}`} snapshot={snapshot} />)}</> : null}</section>; }
function AllocationSnapshot({ snapshot }: { snapshot: PaymentAllocationHistory["snapshots"][number] }) { const observed = snapshot.kind === "provider_observation"; const merchantTransfer = snapshot.allocations.find((entry) => entry.key === "merchant_payout" && entry.provider_transfer_id); const transferConfirmed = Boolean(merchantTransfer && snapshot.observation_status === "confirmed"); const state = !observed ? "Planejado" : transferConfirmed ? "Repasse confirmado" : snapshot.observation_status === "confirmed" ? "Observação confirmada" : "Divergência bloqueada"; const color = !observed ? "var(--color-brand)" : snapshot.observation_status === "confirmed" ? "var(--color-success)" : "var(--color-error)"; return <article style={{ display: "grid", gap: 9, padding: 12, border: "1px solid var(--color-border)", borderRadius: 10, background: "var(--surface-2)" }}><div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}><strong style={{ color, font: "700 11px var(--font-mono)", textTransform: "none" }}>{state}</strong><span style={{ color: "var(--color-text-faint)", font: "11px var(--font-mono)" }}>{snapshot.provider} · {formatDateTime(snapshot.confirmed_at ?? snapshot.occurred_at)}</span></div><div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 9 }}><Detail label="Total" value={formatCents(snapshot.planned.gross_cents)} /><Detail label="Taxa da plataforma" value={formatCents(snapshot.planned.platform_fee_cents)} /><Detail label="Repasse planejado" value={formatCents(snapshot.planned.merchant_net_cents)} /><Detail label="Taxa do provedor planejada" value={formatCents(snapshot.planned.provider_fee_cents)} /></div>{snapshot.provider_observed ? <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 9, paddingTop: 9, borderTop: "1px solid var(--color-border)" }}><Detail label="Taxa da plataforma observada" value={snapshot.provider_observed.platform_fee_cents === undefined ? "Não informada" : formatCents(snapshot.provider_observed.platform_fee_cents)} /><Detail label={transferConfirmed ? "Líquido repassado à loja" : "Líquido observado na conta emissora"} value={snapshot.provider_observed.merchant_net_cents === undefined ? "Não informado" : formatCents(snapshot.provider_observed.merchant_net_cents)} />{transferConfirmed ? <Detail label="Recibo da transferência" value={merchantTransfer?.provider_transfer_id ?? "Não informado"} mono /> : null}</div> : null}</article>; }
function PeriodLabel({ period }: { period: { from: string; to: string; time_zone: string } }) { return <span style={{ color: "var(--color-text-faint)", font: "11px var(--font-mono)" }}>{formatDateOnly(period.from)} a {formatDateOnly(period.to)} · {period.time_zone}</span>; }
function ErrorPanel({ message, onRetry }: { message: string; onRetry: () => Promise<void> }) { return <div className="finance-page__error" role="alert" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16, padding: "12px 16px", borderRadius: 10, border: "1px solid var(--color-error)", background: "var(--color-error-bg)", color: "var(--color-error)", font: "13px var(--font-sans)" }}><span>{message}</span><Button variant="outline" size="sm" onClick={() => void onRetry()}>Tentar novamente</Button></div>; }
function MovementBadge({ kind }: { kind: FinanceTransactionKind }) { const refund = kind === "refund"; return <span style={{ display: "inline-flex", alignItems: "center", gap: 5, padding: "4px 8px", borderRadius: 999, color: refund ? "var(--color-error)" : "var(--color-brand)", background: refund ? "var(--color-error-bg)" : "var(--color-brand-subtle)", font: "600 12px var(--font-sans)" }}>{refund ? <ArrowDownRight size={12} /> : <ArrowUpRight size={12} />}{refund ? "Reembolso" : "Pedido"}</span>; }
function StatusBadge({ kind, status }: { kind: FinanceTransactionKind; status: string }) { return <span style={{ display: "inline-flex", minHeight: 23, alignItems: "center", padding: "0 8px", borderRadius: 999, color: kind === "refund" ? "var(--color-error)" : "var(--color-success)", background: kind === "refund" ? "var(--color-error-bg)" : "var(--color-success-bg)", font: "600 12px var(--font-sans)" }}>{kind === "refund" ? "Confirmado" : humanStatus(status)}</span>; }
function Detail({ label, value, mono }: { label: string; value: React.ReactNode; mono?: boolean }) { return <div style={{ display: "grid", gap: 5 }}><span style={kickerStyle}>{label}</span><span style={{ color: "var(--color-text)", font: mono ? "12px var(--font-mono)" : "13px var(--font-sans)", overflowWrap: "anywhere" }}>{value}</span></div>; }
function ReportDetail({ label, value }: { label: string; value: string }) { return <div style={{ display: "grid", gap: 4, paddingBottom: 11, borderBottom: "1px solid var(--color-border)" }}><span style={kickerStyle}>{label}</span><span style={{ color: "var(--color-text)", font: "13px var(--font-sans)" }}>{value}</span></div>; }
function Explainer({ icon, title, text }: { icon: React.ReactNode; title: string; text: string }) { return <div style={{ padding: "0 0 8px" }}><span style={{ color: "var(--color-brand)", display: "inline-flex" }}>{icon}</span><h3 style={{ margin: "9px 0 5px", color: "var(--color-text)", font: "600 13px var(--font-sans)" }}>{title}</h3><p style={{ margin: 0, color: "var(--color-text-faint)", font: "12px/1.5 var(--font-sans)" }}>{text}</p></div>; }
function Legend({ color, label }: { color: string; label: string }) { return <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><i aria-hidden style={{ width: 8, height: 8, borderRadius: 99, background: color }} />{label}</span>; }
function EmptyChart({ message = "Ainda não há movimentações neste período." }: { message?: string }) { return <div style={{ padding: 20 }}><EmptyState title="Sem movimentações" description={message} /></div>; }
export function rangeFor(preset: Exclude<RangePreset, "custom">): { from: string; to: string } { const to = toSaoPauloDate(new Date()); if (preset === "today") return { from: to, to }; const days = preset === "7d" ? 6 : preset === "15d" ? 14 : 29; return { from: addDays(to, -days), to }; }
function toSaoPauloDate(date: Date): string { const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date); const value = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? ""; return `${value("year")}-${value("month")}-${value("day")}`; }
function addDays(value: string, days: number): string { const [year, month, day] = value.split("-").map(Number); return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10); }
function formatBrl(value: number): string { return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(value); }
function formatCents(value: number): string { return formatBrl(value / 100); }
function formatInteger(value: number): string { return new Intl.NumberFormat("pt-BR").format(value); }
function formatCompactBrl(value: number): string { return value >= 1000 ? `R$ ${(value / 1000).toFixed(value >= 10000 ? 0 : 1)}k` : formatBrl(value); }
function formatDateOnly(value: string): string { const [year, month, day] = value.split("-"); return year && month && day ? `${day}/${month}/${year}` : value; }
function formatDateTime(value: string): string { const date = new Date(value); return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }); }
function shortDate(value: string): string { const [, month, day] = value.split("-"); return month && day ? `${day}/${month}` : value; }
function humanStatus(status: string): string { const lowered = status.toLowerCase(); return ["approved", "paid", "succeeded", "captured"].includes(lowered) ? "Concluído" : status; }
function displayError(error: unknown, fallback: string): string { if (error instanceof DashboardHttpError) { if (error.status === 403) return "Sua conta não tem permissão para acessar o Financeiro."; if (error.status === 0) return "Não foi possível conectar ao servidor. Verifique sua conexão."; } return fallback; }

const kickerStyle: React.CSSProperties = { color: "var(--color-text-faint)", font: "500 13px var(--font-sans)", letterSpacing: "normal", textTransform: "none" };
const panelHeaderStyle: React.CSSProperties = { display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 14, padding: "20px 20px 16px" };
const panelTitleStyle: React.CSSProperties = { margin: "6px 0 0", color: "var(--color-text)", font: "600 16px var(--font-sans)", letterSpacing: "-0.01em" };
const tableHeaderStyle: React.CSSProperties = { textAlign: "left", padding: "10px 20px", borderBottom: "1px solid var(--color-border)", color: "var(--color-text-faint)", font: "600 13px var(--font-sans)", letterSpacing: "normal" };
const tableCellStyle: React.CSSProperties = { padding: "14px 20px", borderBottom: "1px solid var(--color-border)", color: "var(--color-text-muted)", font: "13px var(--font-sans)", verticalAlign: "middle" };
