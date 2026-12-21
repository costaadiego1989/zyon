import { useEffect, useState } from "react";
import type { MetaAdsAdSales, MetaAdsCampaignSalesPage, MetaAdsMetrics } from "@zyon/shared-types";
import type { MetaAdsAgentApi } from "../../api/endpoints/meta-ads-agent.js";
import { Button } from "../../components/Button.js";
import { Pagination } from "../../components/Pagination.js";
import { money, attributionWindowLabel } from "./presentation.js";
import "./campaign-workspace.css";

export interface CampaignSalesResultsProps {
  merchantId: string;
  campaignId: string;
  since: string;
  until: string;
  api: Pick<MetaAdsAgentApi, "campaignSales">;
  metrics?: MetaAdsMetrics | null;
  showMeta?: boolean;
  initialAdId?: string;
}

const day = (value: string) => value.slice(0, 10).split("-").reverse().join("/");
const updated = (value: string) => new Date(value).toLocaleString("pt-BR");
const adLabel = (id: string | null, name?: string | null) => id && id !== "unidentified"
  ? (name || "Anúncio") + " · ID " + id : "Anúncio não identificado";

export function CampaignSalesResults(props: CampaignSalesResultsProps) {
  const { merchantId, campaignId, since, until, initialAdId } = props;
  return <Sales key={JSON.stringify([merchantId, campaignId, since, until, initialAdId])} {...props} />;
}

function Sales({ merchantId, campaignId, since, until, api, metrics, showMeta = true, initialAdId }: CampaignSalesResultsProps) {
  const [data, setData] = useState<MetaAdsCampaignSalesPage | null>(null);
  const [error, setError] = useState(false);
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [orders, setOrders] = useState(false);
  const [filter, setFilter] = useState<{adId?: string; currency?: string}>(initialAdId ? { adId: initialAdId } : {});
  const select = (group?: MetaAdsAdSales) => {
    setData(null);
    setError(false);
    setPage(1);
    setOrders(!!group);
    setFilter(group ? { adId: group.adId ?? "unidentified", currency: group.currency } : {});
  };
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setData(null);
    setError(false);
    void (async () => {
      try {
        const value = await api.campaignSales(campaignId, { since, until, page, ...filter }, signal);
        if (signal.aborted) return;
        if (value.status !== "available" || value.campaignId !== campaignId || value.since !== since || value.until !== until ||
            (filter.adId && value.adId !== filter.adId) || (filter.currency && value.currency !== filter.currency)) {
          setError(true);
        } else setData(value);
      } catch {
        if (!signal.aborted) setError(true);
      }
    })();
    return () => controller.abort();
  }, [api, campaignId, since, until, page, revision, filter]);

  const meta = metrics?.since === since && metrics.until === until && metrics.campaignId === campaignId ? metrics : null;
  const mixed = data?.byCurrency && data.byCurrency.length > 1;
  return <section className={"ads-sales" + (showMeta ? "" : " ads-sales--store-only")} aria-label="Resultados da campanha">
    <header><h3>{showMeta ? "Resultados" : "Vendas confirmadas na loja"}</h3><span>{day(since)} a {day(until)}</span></header>
    <div className="ads-sales__sources">
      <section aria-label="Vendas na Zyon">
        <h4>Confirmado na sua loja</h4>
        {filter.adId && <div className="ads-sales__filter">
          <strong>{adLabel(filter.adId, data?.byAd?.[0]?.adName)}{filter.currency && " · " + filter.currency}</strong>
          <Button size="sm" variant="outline" onClick={() => select()}>Todos os anúncios</Button>
        </div>}
        {error ? <div role="alert">
          <p>Vendas confirmadas indisponíveis. Isso não significa que não houve vendas.</p>
          <Button size="sm" variant="outline" onClick={() => setRevision(n => n + 1)}>Consultar vendas novamente</Button>
        </div> : !data ? <p role="status">Consultando vendas…</p> : <>
          {data.adVerification && <p role="status">{data.adVerification === "pending"
            ? "Verificação de anúncios em andamento." : "Verificação de anúncios indisponível."}
            {" "}Os totais incluem apenas créditos já confirmados.</p>}
          <dl>
            {mixed ? data.byCurrency?.map(row => <div key={row.currency}>
              <dt>Receita líquida · {row.currency}</dt><dd>{money(row.confirmedRevenueCents, row.currency)}</dd>
            </div>) : <div><dt>Receita líquida</dt>
              <dd>{data.currency ? money(data.confirmedRevenueCents, data.currency) : "Indisponível"}</dd></div>}
            <div><dt>Compras pagas</dt><dd>{data.paidOrders}</dd></div>
          </dl>
          <p>Por data do pagamento · {data.timezone || "Fuso não informado"}. O Funil considera a data de entrada.</p>
          <p>Receita após os reembolsos. Último clique em até 7 dias. Pedidos antigos mantêm a regra histórica.</p>
          {(!filter.adId || filter.currency) && <Button size="sm" variant="ghost" onClick={() => setOrders(value => !value)}>
            {orders ? "Ocultar pedidos" : "Ver pedidos"}
          </Button>}
          {filter.adId && !data.paidOrders && <p>Nenhum pedido pago vinculado a este anúncio no período.</p>}
          {filter.currency || !data.byAd?.length ? null :
            <div className="ads-sales__groups" aria-label="Receita por anúncio">
              <h5>Receita líquida por anúncio</h5>
              {data.byAd.map(row => <article key={row.currency + "-" + row.adId}>
                <div>
                  <strong>{adLabel(row.adId, row.adName)}</strong>
                  <p>{row.paidOrders} {row.paidOrders === 1 ? "pedido" : "pedidos"} · {money(row.confirmedRevenueCents, row.currency)} ({row.currency})</p>
                </div>
                <Button size="sm" variant="outline"
                  aria-label={"Ver pedidos " + (row.adId ? "do anúncio " + row.adId : "sem anúncio identificado") + " em " + row.currency}
                  onClick={() => select(row)}>Ver pedidos</Button>
              </article>)}
            </div>}

          <small>Atualizado em {updated(data.updatedAt)}</small>
        </>}
      </section>
      <ProviderResults hidden={!showMeta} metrics={showMeta ? meta : null} />
    </div>
    {orders && data && <div className="ads-sales__orders">
      <h4>Pedidos que compõem o total</h4>
      {data.orders.length ? <div className="ads-sales__table" role="region" aria-label="Pedidos pagos" tabIndex={0}>
        <table>
          <thead><tr><th>Pedido</th><th>Pagamento</th><th>Valor pago</th><th>Reembolso</th><th>Receita líquida</th></tr></thead>
          <tbody>{data.orders.map(order => <tr key={order.orderId}>
            <td><a href={"?" + new URLSearchParams({ tab:"shipments", adOrder:order.orderId, adStore:merchantId }) + "#shipments"}>
              Ver pedido {order.orderId.slice(-8)}</a></td>
            <td>{data.timezone ? new Date(order.paidAt).toLocaleString("pt-BR", {
              timeZone:data.timezone, dateStyle:"short", timeStyle:"short",
            }) : "Fuso não informado"}</td>
            <td>{money(order.paidCents, order.currency)}</td>
            <td>{money(order.refundedCents, order.currency)}</td>
            <td>{money(order.netRevenueCents, order.currency)}</td>
          </tr>)}</tbody>
        </table>
      </div> : <p>Nenhum pedido pago vinculado neste período.</p>}
      {data.pages > 1 && <Pagination page={data.page} pageSize={data.pageSize} total={data.paidOrders ?? 0}
        onChange={next => { setData(null); setPage(next); }} />}
    </div>}
  </section>;
}

function ProviderResults({ metrics: m, hidden }: { metrics: MetaAdsMetrics | null; hidden: boolean }) {
  return <section aria-label="Resultados da Meta" hidden={hidden}>
    <h4>Informado pela Meta</h4>
    {m ? <>
      <dl>
        <div><dt>Vendas atribuídas</dt><dd>{money(m.attributedRevenueCents, m.currency)}</dd></div>
        <div><dt>Compras informadas</dt><dd>{m.attributedPurchases ?? "Indisponível"}</dd></div>
        <div><dt>Valor gasto</dt><dd>{money(m.spendCents, m.currency)}</dd></div>
        {m.roas != null && <div><dt>Retorno em vendas</dt><dd>{m.roas.toLocaleString("pt-BR")}×</dd></div>}
      </dl>
      {m.roas != null && <p>O retorno mostra a receita para cada R$ 1 investido, segundo a Meta. Não é o lucro.</p>}
      <p>A Meta usa uma regra própria. Estes valores não são somados às vendas da Zyon.</p>
      <small>{m.effectiveAttributionWindow ? "Janela efetiva de " + attributionWindowLabel(m.effectiveAttributionWindow)
        : "Janela efetiva não informada"} (prazo para contar a venda após o anúncio).
        {m.requestedAttributionWindow && " Consulta solicitada para " + attributionWindowLabel(m.requestedAttributionWindow) + "."}</small>
      <small>Atualizado em {updated(m.updatedAt)}{m.stale && " · Dados desatualizados"}</small>
    </> : <p>Sem dados da Meta para este período.</p>}
  </section>;
}
