import React, { useEffect, useState } from "react";
import { Button } from "../../components/Button.js";
import { DashboardHttpError } from "../../api/http/error.js";
import type { DashboardApi } from "../../hooks/useApi.js";
import type {
  ConversionFilters,
  ConversionReport,
} from "../../api/endpoints/checkout-settings.js";

const dimensions = {
  channel: {
    title: "Canal da compra",
    choices: { storefront: "Vitrine", whatsapp: "WhatsApp" },
  },
  strategy: {
    title: "Estratégia da oferta",
    choices: {
      savings: "Maior economia para o cliente",
      balanced: "Equilíbrio",
      ticket: "Maior ticket médio",
    },
  },
  feature: {
    title: "Recurso de conversão",
    choices: {
      coupon: "Banner com cupom",
      countdown: "Contador",
      shipping: "Progresso de frete grátis",
      reviews: "Avaliações",
      complement: "Produto complementar",
      payment: "Benefícios de pagamento",
      cashback: "Progresso de cashback",
      savings: "Economia total",
    },
  },
};
const stages: Record<string, string> = {
  cart: "Carrinho",
  identity: "Identificação",
  shipping: "Entrega",
  payment: "Pagamento",
};
const money = (n: number | null) =>
  n == null
    ? "—"
    : (n / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const percent = (n: number | null) =>
  n == null
    ? "—"
    : n.toLocaleString("pt-BR", { style: "percent", maximumFractionDigits: 1 });
const grid = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,170px),1fr))",
  gap: 16,
};
type Props = {
  api: Pick<DashboardApi, "getCheckoutConversion">;
  merchantId: string;
  from: string;
  to: string;
  resetPeriod?: () => void;
  refresh?: number;
};
export function ConversionMetrics({
  api,
  merchantId,
  from,
  to,
  resetPeriod,
  refresh,
}: Props) {
  const [filters, setFilters] = useState<
    Omit<ConversionFilters, "from" | "to">
  >({});
  const [data, setData] = useState<ConversionReport>();
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let current = true;
    setData(undefined);
    setError("");
    void api.getCheckoutConversion(merchantId, { from, to, ...filters }).then(
      (value) => {
        if (current) setData(value);
      },
      (err) => {
        if (current)
          setError(
            err instanceof DashboardHttpError && err.status === 403
              ? "Sem permissão para consultar estes indicadores."
              : "Não foi possível carregar os indicadores."
          );
      }
    );
    return () => {
      current = false;
    };
  }, [api, merchantId, from, to, filters, retry, refresh]);
  const detail = !!resetPeriod;
  return (
    <section
      className="panel"
      style={{
        padding: 20,
        display: "grid",
        gap: 16,
        minWidth: 0,
        overflowWrap: "anywhere",
      }}
      aria-label="Conversão do checkout"
    >
      <h2 style={{ margin: 0, fontSize: "1.1rem" }}>Conversão do checkout</h2>
      {detail ? (
        <div style={grid}>
          {(Object.keys(dimensions) as (keyof typeof dimensions)[]).map(
            (key) => {
              const { title, choices } = dimensions[key];
              return (
                <label
                  key={key}
                  style={{ display: "grid", gap: 6, minWidth: 0, fontSize: 13 }}
                >
                  {title}
                  <select
                    className="ui-filter-select"
                    style={{ width: "100%", minWidth: 0 }}
                    aria-label={title}
                    value={filters[key] ?? ""}
                    onChange={(e) =>
                      setFilters({
                        ...filters,
                        [key]: e.currentTarget.value || undefined,
                      })
                    }
                  >
                    <option value="">Todos</option>
                    {Object.entries(choices).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
              );
            }
          )}
          <Button
            size="sm"
            variant="outline"
            style={{ alignSelf: "end" }}
            onClick={() => {
              setFilters({});
              resetPeriod();
            }}
          >
            Limpar filtros
          </Button>
        </div>
      ) : (
        <small>
          {from.split("-").reverse().join("/")} a{" "}
          {to.split("-").reverse().join("/")} · Todos os canais
        </small>
      )}
      {error ? (
        <div role="alert">
          {error}{" "}
          <Button
            size="sm"
            variant="outline"
            onClick={() => setRetry(retry + 1)}
          >
            Tentar novamente
          </Button>
        </div>
      ) : !data ? (
        <span role="status">Carregando indicadores…</span>
      ) : !data.sessions ? (
        <span>Sem dados para os filtros selecionados</span>
      ) : (
        <Numbers data={data} detail={detail} />
      )}
      {!detail && !error && data && (
        <a
          style={{ textDecoration: "underline" }}
          href={"#finance?tab=reports&" + new URLSearchParams({ from, to })}
        >
          Ver em Relatórios
        </a>
      )}
    </section>
  );
}

function Numbers({
  data: d,
  detail,
}: {
  data: ConversionReport;
  detail: boolean;
}) {
  const stats: Record<string, string | number> = {
    Conversão: percent(d.conversionRate),
    Aceitação: percent(d.acceptanceRate),
    "Pedidos pagos": d.orders,
    "Ticket médio": money(d.averageCents),
  };
  if (detail)
    Object.assign(stats, {
      "Sessões iniciadas": d.sessions,
      "Sessões pagas": d.converted,
      "Ofertas exibidas": d.exposed,
      Aceitas: d.accepted,
      Recusadas: d.declined,
      "Total pago": money(d.paidCents),
      "Complementos atribuídos": money(d.attributedCents),
      "Descontos nos itens": money(d.discountCents),
    });
  return (
    <>
      <dl
        style={{
          ...grid,
          margin: 0,
          gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,120px),1fr))",
        }}
      >
        {Object.entries(stats).map(([label, value]) => (
          <div key={label} style={{ minWidth: 0, overflowWrap: "anywhere" }}>
            <dt style={{ color: "var(--color-text-muted)", fontSize: 13 }}>
              {label}
            </dt>
            <dd
              style={{
                margin: "5px 0 0",
                fontSize: "1.2rem",
                fontWeight: 600,
                fontVariantNumeric: "tabular-nums",
              }}
            >
              {value}
            </dd>
          </div>
        ))}
      </dl>
      {detail && (
        <>
          <small>
            Consideramos sessões iniciadas no período e ofertas vistas na
            vitrine ou entregues pelo WhatsApp. A atribuição soma os itens
            adicionados e pagos, sem frete. Esse valor não comprova aumento de
            vendas.
          </small>
          <div>
            <strong>Abandono por etapa</strong>
            <p>
              {Object.entries(d.abandonment)
                .map(([key, n]) => stages[key] + " (" + n + ")")
                .join(" · ") || "Nenhuma sessão encerrada sem pagamento."}
            </p>
          </div>
          <div>
            <strong>Margem bruta estimada dos itens</strong>
            <p>
              {d.margin ? (
                <>
                  {money(d.margin.beforeCents)} antes dos descontos e{" "}
                  {money(d.margin.afterCents)} depois. Impacto de{" "}
                  {money(d.margin.impactCents)} com os mesmos custos. Usamos o
                  custo registrado no pedido ou, na ausência dele, o do
                  catálogo.
                </>
              ) : d.orders ? (
                "Estimativa indisponível por falta de custos dos produtos."
              ) : (
                "Sem pedidos pagos."
              )}
            </p>
          </div>
        </>
      )}
    </>
  );
}
