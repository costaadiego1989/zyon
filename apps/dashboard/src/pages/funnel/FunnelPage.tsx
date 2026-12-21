import { AlertTriangle, Download, ShoppingCart, Store } from "lucide-react";
import { useState } from "react";
import type { MerchantProfile } from "../../api-client.js";
import { PageHeader } from "../../components/PageHeader.js";
import { TabBar } from "../../components/TabBar.js";
import { EmptyState } from "../../components/EmptyState.js";
import { Button } from "../../components/Button.js";
import { PageLoader } from "../../components/PageLoader.js";
import { PeriodFilter } from "../../components/PeriodFilter.js";
import { FilterSelect } from "../../components/FilterToolbar.js";
import { useHistoryReport, useJourneyFunnelPage, type FunnelBreakdownDimension } from "./useFunnelPage.js";
import { FunnelChart } from "./components/FunnelChart.js";
import { FunnelMetrics } from "./components/FunnelMetrics.js";
import { FunnelBreakdown } from "./components/FunnelBreakdown.js";
import { FunnelFilters } from "./components/FunnelFilters.js";
import { ActiveSessionsList } from "./components/ActiveSessionsList.js";
import { BottleneckBanner } from "./components/BottleneckBanner.js";
import "./funnel-page.css";

const PERIODS = [
  { key: "today", label: "Hoje" },
  { key: "7d", label: "7 dias" },
  { key: "30d", label: "30 dias" },
  { key: "90d", label: "90 dias" },
] as const;

export function FunnelPage({ me }: { apiBaseUrl: string; me: MerchantProfile }) {
  return <JourneyReport key={JSON.stringify([me.id, me.user_id, me.role])} me={me} />;
}

function JourneyReport({ me }: { me: MerchantProfile }) {
  const media = me.role === "OWNER" || me.role === "ADMIN";
  const vm = useJourneyFunnelPage({ merchantId: me.id, media });
  const { metrics, report } = vm;
  const coverage = report?.coverage;
  const [historyOpen, setHistoryOpen] = useState(false);
  const source = vm.checkout ? "checkout" : "storefront";

  return (
    <div className="dashboard-content page-container funnel-page">
      <PageHeader title="Funil de conversão"
        description="Acompanhe as jornadas iniciadas no período, mesmo quando o cliente troca de canal."
        actions={<Button variant="outline" onClick={vm.exportCsv} disabled={!report}>
          <Download size={16} /> Exportar CSV
        </Button>} />
      <TabBar label="Visão do funil" tabs={[
        { key: "storefront", label: "Jornadas", icon: <Store size={16} /> },
        { key: "checkout", label: "Checkout", icon: <ShoppingCart size={16} /> },
      ]} activeTab={source} onTabChange={tab => vm.setCheckout(tab === "checkout")} />
      <section className="funnel-query" aria-label="Filtros do funil">
        <PeriodFilter
          presets={PERIODS}
          active={vm.dateRange.from || vm.dateRange.to ? "custom" : vm.period}
          onPreset={key => { vm.setPeriod(key as typeof vm.period); vm.setDateRange({ from: "", to: "" }); }}
          from={vm.dateRange.from}
          to={vm.dateRange.to}
          onDate={(field, value) => vm.setDateRange({ ...vm.dateRange, [field]: value })}
          action={<div className="funnel-query-options">
          <FilterSelect
            ariaLabel="Segmentar resultados"
            width={200}
            value={vm.breakdown}
            onChange={value => vm.setBreakdown(value as FunnelBreakdownDimension)}
            options={[
              { value: "none", label: "Sem segmentação" },
              { value: "device", label: "Por dispositivo" },
              { value: "buyer_type", label: "Por tipo de comprador" },
              { value: "payment_method", label: "Por pagamento" },
            ]}
          />
          <label className="funnel-query-compare">
            <input type="checkbox" aria-label="Comparar com o período anterior" checked={vm.compareEnabled} onChange={event => vm.setCompareEnabled(event.target.checked)} />
            Comparar período anterior
          </label>
        </div>}
        />
        <FunnelFilters value={vm.origin} onChange={vm.setOrigin} origins={vm.origins} />
        {(vm.dateRange.from || vm.dateRange.to || vm.breakdown !== "none" || vm.compareEnabled ||
          vm.origin.channel !== "all" || vm.origin.campaignId) &&
          <Button variant="ghost" onClick={() => {
            vm.setDateRange({ from: "", to: "" });
            vm.setBreakdown("none");
            vm.setCompareEnabled(false);
            vm.setOrigin({ channel: "all" });
          }}>Limpar filtros adicionais</Button>}
      </section>
      <section className="funnel-results" aria-label="Resultados do funil">
        {vm.error && <EmptyState icon={AlertTriangle} title="Confira a consulta do funil" description={vm.error}
          action={<Button variant="outline" onClick={vm.refresh}>Tentar novamente</Button>} />}
        {vm.loading && <div role="status"><PageLoader />Carregando jornadas…</div>}
        {report && metrics && <>
          {media && (report.adVerification === "unavailable" || report.previous?.adVerification === "unavailable") &&
            <p className="funnel-reading-note" role="status">
              Verificação de anúncios indisponível na Meta. Algumas origens ainda aguardam confirmação.
              Os anúncios já verificados continuam visíveis.
            </p>}
          <FunnelMetrics metrics={metrics} previous={vm.previous} registration={vm.checkout ? undefined : report}
            processedAt={report.processedAt} timeZone={report.timeZone} />
          {!vm.checkout && vm.origin.channel === "all" && <p className="funnel-reading-note">
            Storefront {report.channels.storefront} · WhatsApp {report.channels.whatsapp}
            {report.channels.unknown > 0 && <> · {report.unknownChannelLabel} {report.channels.unknown}</>}
          </p>}
          {coverage?.hasEarlierHistory && coverage.legacyPaths[source] && <div className="funnel-history">
            <p>Há sessões anteriores à medição por jornada{coverage.firstEntryAt &&
              " iniciada em " + new Date(coverage.firstEntryAt).toLocaleDateString("pt-BR", { timeZone: report.timeZone })}.
              O histórico usa o período selecionado e não permite filtrar por canal ou anúncio.</p>
            {media ? <Button variant="outline" onClick={() => setHistoryOpen(open => !open)}>
              {historyOpen ? "Fechar histórico" : "Consultar histórico"}
            </Button> : <p>Solicite o histórico ao administrador da loja.</p>}
            {historyOpen && media && <History merchantId={me.id} selection={vm} />}
          </div>}
          {metrics.totalJourneys > 0 && <div className={"fnl-body" + (vm.breakdown === "none" ? " no-breakdown" : "")}>
            <FunnelChart metrics={metrics} abandonment={vm.checkout ? undefined : report.abandonment} />
            {vm.breakdown !== "none" && <FunnelBreakdown breakdowns={vm.groups} dimension={vm.breakdown} />}
          </div>}
        </>}
        <ActiveSessionsList origins={vm.origins} activity={vm.activity} error={vm.activityError}
          onPage={vm.setActivePage} retry={vm.refreshActivity} />
      </section>
    </div>
  );
}

function History({ merchantId, selection }: { merchantId: string; selection: ReturnType<typeof useJourneyFunnelPage> }) {
  const { data, loading, error, refresh, exportCsv } = useHistoryReport(merchantId, selection);
  if (loading) return <PageLoader />;
  if (!data) return <div role="alert">{error} <Button onClick={refresh}>Atualizar histórico</Button></div>;
  return <>
    <h3>Histórico de sessões · {selection.checkout ? "Checkout" : "Storefront"}</h3>
    <FunnelMetrics data={data} />
    {data.bottleneck && <BottleneckBanner bottleneck={data.bottleneck} steps={data.steps} />}
    <FunnelChart steps={data.steps} transitions={data.transitions} />
    {selection.breakdown !== "none" && <FunnelBreakdown breakdowns={data.breakdowns ?? {}} dimension={selection.breakdown} />}
    <Button variant="outline" onClick={exportCsv}>Exportar histórico</Button>
  </>;
}
