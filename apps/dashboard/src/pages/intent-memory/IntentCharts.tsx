import { useEffect, useState } from "react";
import { useApi } from "../../hooks/useApi.js";
import type { IntentSummary } from "../../api/endpoints/merchants.js";
import { Button } from "../../components/Button.js";
const labels: Record<string, string> = {
  items_viewed: "Viram produtos",
  comparisons_made: "Compararam opções",
  objections_raised: "Apresentaram objeções",
  checkout_stage_reached: "Avançaram no checkout",
  high: "Alta",
  medium: "Média",
  low: "Baixa",
};
export function IntentBars({ data }: { data: IntentSummary }) {
  return (
    <>
      <p>
        Fonte de dados · Memória de intenção dos últimos {data.days} dias com
        consentimento ativo. Cada barra conta registros. Um registro pode ter
        mais de um sinal ou interesse.
      </p>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,220px),1fr))",
          gap: 24,
        }}
      >
        {(
          [
            [
              "behavior",
              "Comportamento",
              "Veja como os compradores interagem com a loja.",
            ],
            [
              "interests",
              "Interesses",
              "Identifique as categorias mais procuradas.",
            ],
            [
              "urgency",
              "Urgência de compra",
              "Compare a intensidade dos sinais de decisão.",
            ],
          ] as const
        ).map(([key, title, note]) => {
          const items = data[key],
            max = Math.max(1, ...items.map((item) => item.count));
          return (
            <div key={key}>
              <h3>{title}</h3>
              <p>{note}</p>
              {!items.length && <p>Sem sinais no período.</p>}
              {items.map((item) => (
                <div
                  key={item.label}
                  style={{ marginBlock: 12, overflowWrap: "anywhere" }}
                >
                  <span>
                    {key === "interests"
                      ? item.label
                      : labels[item.label] ?? item.label}{" "}
                    · <strong>{item.count}</strong>
                  </span>
                  <div
                    aria-hidden
                    style={{
                      height: 8,
                      borderRadius: 4,
                      marginTop: 5,
                      background: "var(--color-border)",
                    }}
                  >
                    <div
                      style={{
                        height: "100%",
                        borderRadius: 4,
                        background: "var(--color-brand)",
                        width: (item.count * 100) / max + "%",
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          );
        })}
      </div>
      <p>
        Os sinais ajudam a entender a intenção de compra. Para avaliar receita,
        compare os grupos na página de impacto.
      </p>
    </>
  );
}
export function IntentCharts() {
  const api = useApi();
  const [days, setDays] = useState(30),
    [revision, setRevision] = useState(0),
    [data, setData] = useState<IntentSummary>(),
    [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setError(false);
    setData(undefined);
    api
      .getIntentSummary(days, controller.signal)
      .then((next) => {
        if (!controller.signal.aborted) setData(next);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      });
    return () => controller.abort();
  }, [api, days, revision]);
  return (
    <section className="panel intent-memory-section">
      <h2>Comportamento e interesses</h2>
      <label>
        Período dos gráficos{" "}
        <select
          className="zyn-input"
          value={days}
          onChange={(e) => setDays(Number(e.target.value))}
        >
          {[7, 30, 90].map((n) => (
            <option key={n} value={n}>
              Últimos {n} dias
            </option>
          ))}
        </select>
      </label>
      {error ? (
        <div role="alert">
          Gráficos indisponíveis.{" "}
          <Button onClick={() => setRevision((n) => n + 1)}>
            Tentar novamente
          </Button>
        </div>
      ) : data && data.days === days ? (
        <IntentBars data={data} />
      ) : (
        <p role="status">Consultando sinais…</p>
      )}
    </section>
  );
}
