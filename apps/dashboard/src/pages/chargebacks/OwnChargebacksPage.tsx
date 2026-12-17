import { PeriodFilter } from "../../components/PeriodFilter.js";
import { AlertCircle, CircleCheck, CircleX, Clock, ListFilter, RefreshCw, Scale, ShieldAlert } from "lucide-react";
import React, { useState } from "react";

import type { MerchantProfile } from "../../api-client.js";
import { PageHeader } from "../../components/PageHeader.js";
import { Button } from "../../components/Button.js";
import { EmptyState } from "../../components/EmptyState.js";
import { PageLoader } from "../../components/PageLoader.js";
import { FilterToolbar, FilterSelect } from "../../components/FilterToolbar.js";
import { DataPanel } from "../../components/DataPanel.js";
import { useChargebacksPage, type OwnChargeback } from "./useChargebacksPage.js";
import "./chargebacks.css";

const STATUS_META: Record<OwnChargeback["disputeStatus"], { label: string; tone: string }> = {
  pending: { label: "Em análise", tone: "warning" },
  disputed: { label: "Em contestação", tone: "info" },
  won: { label: "Resolvido a favor", tone: "success" },
  lost: { label: "Resolvido contra", tone: "error" },
};
const providerLabel = (provider: string) =>
  (({ mercadopago: "Mercado Pago", asaas: "Asaas", stripe: "Stripe" } as Record<string, string>)[provider] ??
  provider);
const formatDate = (value: string) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Não informado"
    : date.toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone:"America/Sao_Paulo" });
};
export function OwnChargebacksPage(props: { apiBaseUrl: string; me: MerchantProfile | null }) {
  return <ChargebackList key={props.me?.id} {...props} />;
}
const localDay = new Intl.DateTimeFormat("sv-SE", {timeZone:"America/Sao_Paulo"});
function ChargebackList(props: {apiBaseUrl:string;me:MerchantProfile|null}) {
  const [dates,setDates] = useState({from:"",to:"",period:"all"});
  const invalid = !!dates.to && dates.from > dates.to;
  const { chargebacks, loading, error, refetch } = useChargebacksPage(props.apiBaseUrl, !!props.me);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [provider, setProvider] = useState("all");
  const [page, setPage] = useState(1);
  const filtered = chargebacks.filter(
    (item) =>
      (!dates.from && !dates.to || (Number.isFinite(Date.parse(item.disputeOpenedAt)) &&
        localDay.format(new Date(item.disputeOpenedAt)) >= dates.from &&
        (!dates.to || localDay.format(new Date(item.disputeOpenedAt)) <= dates.to))) &&
      (status === "all" || item.disputeStatus === status) &&
      (provider === "all" || item.provider === provider) &&
      [item.orderId, item.paymentIntentId, item.disputeReason]
        .join(" ")
        .toLowerCase()
        .includes(search.trim().toLowerCase())
  );
  const safePage = Math.min(page, Math.max(1, Math.ceil(filtered.length / 10)));
  const clear = () => {
    setDates({from:"",to:"",period:"all"});
    setSearch("");
    setStatus("all");
    setProvider("all");
    setPage(1);
  };
  if (!props.me)
    return (
      <PageHeader
        title="Contestações de pagamento"
        description="Faça login para acompanhar as contestações da sua loja."
      />
    );
  return (
    <div className="page-container own-chargebacks-page">
      <PageHeader
        title="Contestações de pagamento"
        description="Acompanhe pedidos contestados e o estado informado pelo provedor de pagamento."
        actions={
          <Button variant="outline" onClick={() => void refetch()} disabled={loading}>
            <RefreshCw size={16} /> Atualizar
          </Button>
        }
      />
      {loading ? (
        <PageLoader variant="section" />
      ) : error ? (
        <EmptyState
          icon={AlertCircle}
          title="Contestações indisponíveis"
          description={error}
          action={<Button onClick={() => void refetch()}>Tentar novamente</Button>}
        />
      ) : (
        <>
          <PeriodFilter presets={[{key:"all",label:"Todos"},{key:"7",label:"Últimos 7 dias"},{key:"30",label:"Últimos 30 dias"}]}
            active={dates.period} from={dates.from} to={dates.to}
            onDate={(field,value)=>{setDates(prev=>({...prev,[field]:value,period:""}));setPage(1);}}
            onPreset={period=>{
              const to=localDay.format(new Date());
              const from=new Date(to);
              from.setUTCDate(from.getUTCDate()-Number(period)+1);
              setDates(period==="all"?{from:"",to:"",period}:{from:from.toISOString().slice(0,10),to,period});
              setPage(1);
            }}
            action={<Button variant="outline" onClick={clear}>Limpar filtros</Button>}
          />
          <FilterToolbar edgeToEdge
            tabs={[
              { key: "all", label: "Todas", icon: <ListFilter size={16} /> },
              { key: "pending", label: "Em análise", icon: <Clock size={16} /> },
              { key: "disputed", label: "Em contestação", icon: <Scale size={16} /> },
              { key: "won", label: "A favor", icon: <CircleCheck size={16} /> },
              { key: "lost", label: "Contra", icon: <CircleX size={16} /> },
            ]}
            activeTab={status}
            onTabChange={(value) => {
              setStatus(value);
              setPage(1);
            }}
            search={search}
            onSearchChange={(value) => {
              setSearch(value);
              setPage(1);
            }}
            searchPlaceholder="Buscar pedido ou motivo"
            extra={
              <FilterSelect
                value={provider}
                onChange={(value) => {
                  setProvider(value);
                  setPage(1);
                }}
                ariaLabel="Provedor do pagamento"
                options={[
                  { value: "all", label: "Todos os provedores" },
                  ...[...new Set(chargebacks.map((item) => item.provider))]
                    .sort()
                    .map((value) => ({ value, label: providerLabel(value) })),
                ]}
              />
            }
          />
          {invalid ? <p role="alert">A data inicial deve ser anterior ou igual à data final.</p> : <DataPanel
            title="Contestações registradas"
            page={safePage}
            pageSize={10}
            total={filtered.length}
            onPageChange={setPage}
            isEmpty={!filtered.length}
            empty={{
              icon: ShieldAlert,
              title: chargebacks.length
                ? "Nenhuma contestação com estes filtros"
                : "Nenhuma contestação registrada",
              description: chargebacks.length
                ? "Ajuste a busca ou limpe os filtros para ver os registros."
                : "As contestações informadas pelos provedores de pagamento aparecerão aqui.",

            }}
          >
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Pedido</th>
                    <th>Provedor</th>
                    <th>Motivo</th>
                    <th>Aberta em</th>
                    <th className="chargebacks-amount">Valor</th>
                    <th>Estado</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.slice((safePage - 1) * 10, safePage * 10).map((item) => {
                    const meta = STATUS_META[item.disputeStatus] ?? {
                      label: "Aguardando atualização",
                      tone: "info",
                    };
                    return (
                      <tr key={item.paymentIntentId}>
                        <td>
                          <code>{item.orderId || item.paymentIntentId}</code>
                        </td>
                        <td>{providerLabel(item.provider)}</td>
                        <td>{item.disputeReason || "Não informado pelo provedor"}</td>
                        <td>{formatDate(item.disputeOpenedAt)}</td>
                        <td className="chargebacks-amount">
                          {new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(
                            item.amountCents / 100
                          )}
                        </td>
                        <td>
                          <span className={`chargebacks-status chargebacks-status--${meta.tone}`}>
                            {meta.label}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </DataPanel>}
        </>
      )}
    </div>
  );
}
