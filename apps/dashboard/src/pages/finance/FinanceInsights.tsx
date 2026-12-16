import type { ReactNode } from "react";
import { PanelHeader } from "./PanelHeader.js";
import type { FinanceSummary } from "../../api/endpoints/finance.js";
const money = (n?: number | null) =>
  n == null
    ? "Indisponível"
    : n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const day = (s: string) => s.split("-").reverse().join("/");
const kinds = {
  pending: "Pendente",
  received: "Recebido",
  provider_fee: "Tarifa do provedor",
  platform_fee: "Taxa da plataforma",
};
function NetChart({
  data,
}: {
  data: NonNullable<FinanceSummary["comparison"]>;
}) {
  const a = data.current.series,
    b = data.previous.series;
  const values = [0, ...a.map((p) => p.net_brl), ...b.map((p) => p.net_brl)];
  const low = Math.min(...values),
    high = Math.max(...values);
  const y = (v: number) => 144 - (136 * (v - low)) / (high - low || 1);
  const x = (i: number) =>
    a.length === 1 ? 320 : 6 + (628 * i) / (a.length - 1);
  return (
    <>
      <svg
        role="img"
        aria-label="Vendas após reembolsos por dia, linha contínua atual e tracejada anterior"
        viewBox="0 0 640 158"
        width="100%"
      >
        <line
          x1={0}
          x2={640}
          y1={y(0)}
          y2={y(0)}
          stroke="var(--color-border)"
        />
        {[b, a].map((series, k) => (
          <g
            key={k}
            color={k ? "var(--color-brand)" : "var(--color-text-muted)"}
          >
            <polyline
              fill="none"
              points={series.map((v, i) => x(i) + "," + y(v.net_brl)).join(" ")}
              stroke="currentColor"
              strokeWidth={2.5}
              strokeDasharray={k ? undefined : "6 5"}
            />
            {series.length <= 31 &&
              series.map((v, i) => (
                <circle
                  key={i}
                  cx={x(i)}
                  cy={y(v.net_brl)}
                  r="3"
                  fill="currentColor"
                >
                  <title>{day(v.date) + " · " + money(v.net_brl)}</title>
                </circle>
              ))}
          </g>
        ))}
      </svg>
      <details>
        <summary>Comparar valores diários</summary>
        <table>
          <thead>
            <tr>
              <th>Data atual</th>
              <th>Vendas líquidas</th>
              <th>Data anterior</th>
              <th>Vendas líquidas</th>
            </tr>
          </thead>
          <tbody>
            {a.map((row, i) => (
              <tr key={row.date}>
                <td>{day(row.date)}</td>
                <td>{money(row.net_brl)}</td>
                <td>{day(b[i].date)}</td>
                <td>{money(b[i].net_brl)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </>
  );
}
function InsightPanel({ eyebrow, title, children }: { eyebrow: string; title: string; children: ReactNode }) {
  return (
    <section className="panel">
      <PanelHeader eyebrow={eyebrow} title={title} />
      <div className="finance-insights__body">{children}</div>
    </section>
  );
}

export function FinanceInsights({ summary }: { summary: FinanceSummary }) {
  const { comparison: c, cash, projections: p } = summary;
  const month = p?.month,
    base = p?.next30;
  return (
    <div className="finance-insights">
      {c && (
        <InsightPanel eyebrow="Comparativo" title="Vendas após reembolsos">
          <dl>
            <div>
              <dt>Período atual · linha contínua</dt>
              <dd>{money(c.current.net_brl)}</dd>
            </div>
            <div>
              <dt>Anterior · linha tracejada</dt>
              <dd>{money(c.previous.net_brl)}</dd>
            </div>
            <div>
              <dt>Diferença</dt>
              <dd>{money(c.change_brl)}</dd>
            </div>
            <div>
              <dt>Variação</dt>
              <dd>
                {c.change_percent == null
                  ? "Indisponível"
                  : c.change_percent.toLocaleString("pt-BR", {
                      maximumFractionDigits: 2,
                    }) + "%"}
              </dd>
            </div>
          </dl>
          <p>
            Pedidos concluídos menos reembolsos confirmados. Comparação com{" "}
            {day(c.previous.period.from)} a {day(c.previous.period.to)}, no
            horário de Brasília.
          </p>
          <NetChart data={c} />
        </InsightPanel>
      )}
      <InsightPanel eyebrow="Disponibilidade" title="Caixa e repasses">
        <dl>
          <div>
            <dt>Recebimentos confirmados</dt>
            <dd>{money(cash?.received_brl)}</dd>
          </div>
          <div>
            <dt>Repasses pendentes</dt>
            <dd>{money(cash?.pending_brl)}</dd>
          </div>
          <div>
            <dt>Taxas da plataforma</dt>
            <dd>{money(cash?.platform_fee_brl)}</dd>
          </div>
          <div>
            <dt>Tarifas do provedor</dt>
            <dd>{money(cash?.provider_fee_brl)}</dd>
          </div>
        </dl>
        <p>
          Somente valores informados pelos provedores. As taxas já consideradas
          no repasse não são descontadas novamente. As datas de pendências
          indicam elegibilidade.
        </p>
        {!!cash?.items.length && (
          <details>
            <summary>Ver por data e provedor</summary>
            <table>
              <thead>
                <tr>
                  <th>Data</th>
                  <th>Provedor</th>
                  <th>Movimento</th>
                  <th>Valor</th>
                </tr>
              </thead>
              <tbody>
                {cash.items.map((i, n) => (
                  <tr key={n}>
                    <td>{day(i.date)}</td>
                    <td>{i.provider}</td>
                    <td>{kinds[i.kind]}</td>
                    <td>{money(i.amount_brl)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        )}
      </InsightPanel>
      <InsightPanel eyebrow="Estimativa" title="Projeção de vendas brutas">
        <dl>
          <div>
            <dt>Realizado no mês</dt>
            <dd>{money(month?.realized_brl)}</dd>
          </div>
          <div>
            <dt>Estimativa para o restante</dt>
            <dd>{money(month?.estimated_brl)}</dd>
          </div>
          <div>
            <dt>Fechamento estimado</dt>
            <dd>{money(month?.closing_brl)}</dd>
          </div>
          <div>
            <dt>Próximos 30 dias</dt>
            <dd>{money(base?.estimated_brl)}</dd>
          </div>
        </dl>
        {p && (
          <p>
            Referência em {day(p.reference)}. O fechamento soma o realizado e a
            média diária dos {month?.days ?? 0} dias completos do mês
            multiplicada pelos dias restantes.{" "}
            {base && (
              <>
                A estimativa de 30 dias usa a média de {day(base.from)} a{" "}
                {day(base.to)}.
              </>
            )}
          </p>
        )}
        {(!month || !base) && (
          <p>Histórico insuficiente para uma ou mais projeções.</p>
        )}
      </InsightPanel>
    </div>
  );
}
