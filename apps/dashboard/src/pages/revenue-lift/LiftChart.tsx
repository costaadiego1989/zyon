import type {
  RevenueLiftSummary,
  RevenueLiftTrendResponse,
} from "../../api/endpoints/revenue-lift.js";
const brl = (value: number) =>
  (value / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
export function LiftChart({
  summary,
  trend,
}: {
  summary: RevenueLiftSummary;
  trend: RevenueLiftTrendResponse;
}) {
  const difference =
    summary.dataQuality?.status === "ready"
      ? summary.estimatedRevenueDifferenceCents
      : null;
  const points = trend.trend.map((d) => ({
    date: d.date,
    value: d.liftPercent == null ? null : d.estimatedDifferenceCents,
  }));
  const max = Math.max(1, ...points.map((p) => Math.abs(p.value ?? 0)));
  const peak = Math.max(
    1,
    summary.holdout.revenueCents,
    summary.treatment.revenueCents
  );
  return (
    <section className="panel" style={{ padding: 20, minWidth: 0 }}>
      <h2>Receita aprovada e incremento estimado</h2>
      <p>
        Últimos {summary.periodDays} dias · Sessões de checkout e pedidos
        aprovados. Compare os totais com o tamanho de cada grupo.
      </p>
      {(
        [
          ["Controle", summary.holdout],
          ["Com IA", summary.treatment],
        ] as const
      ).map(([label, group]) => (
        <div key={label} style={{ marginBlock: 12 }}>
          {label} · {group.sessions} sessões · {brl(group.revenueCents)}
          <div
            style={{
              height: 9,
              borderRadius: 6,
              background: "var(--color-border)",
              marginTop: 6,
            }}
          >
            <div
              style={{
                height: "100%",
                borderRadius: 6,
                width: (100 * group.revenueCents) / peak + "%",
                background:
                  label === "Controle"
                    ? "var(--color-text-muted)"
                    : "var(--color-brand)",
              }}
            />
          </div>
        </div>
      ))}
      <p>
        <strong>
          {difference == null
            ? "Amostra insuficiente para estimar o incremento"
            : "Diferença bruta estimada de " + brl(difference)}
        </strong>
      </p>
      <p>
        Subtraímos da receita com IA a média por sessão do controle multiplicada
        pelas sessões com IA. Cada dia exige ao menos{" "}
        {summary.dataQuality?.minimumCohortSessions ?? 30} sessões por grupo e
        receita positiva no controle. Custos e estornos parciais podem alterar o
        resultado.
      </p>
      {points.some((p) => p.value != null) && (
        <svg
          role="img"
          aria-label="Diferença diária estimada em reais acima ou abaixo de zero"
          width="100%"
          viewBox="0 0 600 150"
        >
          <path d="M0 75 H600" stroke="var(--color-text-muted)" />
          {points.map((p, i) => {
            if (p.value == null) return null;
            const h = (Math.abs(p.value) * 68) / max;
            return (
              <rect
                key={p.date}
                x={((i + 0.1) * 600) / points.length}
                width={480 / points.length}
                height={Math.max(1, h)}
                y={p.value < 0 ? 75 : 75 - h}
                fill={p.value < 0 ? "var(--color-error)" : "var(--color-brand)"}
              >
                <title>{p.date + " · " + brl(p.value)}</title>
              </rect>
            );
          })}
        </svg>
      )}
      <details>
        <summary>Consultar estimativas diárias</summary>
        {points.map((p) => (
          <p key={p.date}>
            {p.date.split("-").reverse().join("/")} ·{" "}
            {p.value == null ? "Amostra insuficiente" : brl(p.value)}
          </p>
        ))}
      </details>
    </section>
  );
}
