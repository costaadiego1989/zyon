import React from "react";
import type { JourneyMetrics, JourneySegment } from "@zyon/shared-types";
import { TrendingUp, Users, AlertTriangle, Clock } from "lucide-react";
import { StatCard, StatCardGroup } from "../../overview/components/StatCard.js";
import type { FunnelData } from "../useFunnelPage.js";

interface FunnelMetricsProps {
  data: FunnelData;
}

interface JourneyProps {
  metrics: JourneyMetrics;
  previous?: JourneyMetrics | null;
  registration?: Pick<JourneySegment, "registrations" | "registrationPercent">;
  timeZone: string;
  processedAt: string | null;
}

export function journeyPercent(value: number | null) {
  return value == null ? "—" : value.toLocaleString("pt-BR", { maximumFractionDigits: 1 }) + "%";
}

export function FunnelMetrics(props: JourneyProps | FunnelMetricsProps) {
  if ("data" in props) return <LegacyMetrics data={props.data} />;
  const { metrics, registration, previous, timeZone, processedAt } = props;
  const total = metrics.totalJourneys;
  const sync = processedAt && new Date(processedAt).toLocaleString("pt-BR", {
    timeZone, dateStyle: "short", timeStyle: "short",
  });
  return <>
    <StatCardGroup columns={4}>
      <StatCard label="Conversão em venda" primary value={journeyPercent(metrics.conversionPercent)}
        note={total ? "Pagamento em até 7 dias" : "Nenhuma jornada no recorte"} />
      <StatCard label="Jornadas convertidas" value={metrics.convertedJourneys + " de " + total}
        note={registration ? "Por data de entrada" : "Com checkout iniciado"} />
      <StatCard label="Pedidos pagos" value={metrics.paidOrders} note="Na janela de conversão" />
      {registration ? <StatCard label="Cadastro concluído"
        value={journeyPercent(registration.registrationPercent)}
        note={registration.registrations + " de " + total + (total === 1 ? " jornada" : " jornadas")} />
        : <StatCard label="Checkouts iniciados" value={total} />}
    </StatCardGroup>
    <div className="journey-window">
      {previous && <p><strong>Período anterior{previous.partial && " (parcial)"}</strong> · {previous.totalJourneys} jornadas
        {" · "}{journeyPercent(previous.conversionPercent)} de conversão · {previous.paidOrders} pedidos pagos</p>}
      <p>{metrics.partial && <strong>Resultado parcial. </strong>}
        Consideramos pagamentos até {metrics.windowHours} horas após a entrada.
        {metrics.partial && " Algumas jornadas ainda podem converter."}</p>
      <p>{sync ? "Dados consolidados até " + sync : "Aguardando sincronização"} · {timeZone}</p>
    </div>
  </>;
}

function LegacyMetrics({ data }: FunnelMetricsProps): React.ReactElement {
  const { totalSessions, overallConversion, transitions, steps, previous } = data;

  let biggestDropOff = 0;
  let biggestDropOffStep = "";
  for (const t of transitions) {
    if (t.dropOff > biggestDropOff) {
      biggestDropOff = t.dropOff;
      biggestDropOffStep = t.from;
    }
  }
  const dropOffLabel = steps.find((s) => s.name === biggestDropOffStep)?.label ?? "—";

  const totalTimeSeconds = transitions.reduce((sum, t) => sum + t.avgTimeSeconds, 0);
  const avgTimeStr = totalSessions > 0 && overallConversion > 0 && totalTimeSeconds > 0
    ? `${Math.floor(totalTimeSeconds / 60)}m ${Math.round(totalTimeSeconds % 60)}s`
    : "—";

  const convTrend = totalSessions > 0 && previous && previous.totalSessions > 0
    ? overallConversion - previous.overallConversion
    : undefined;
  const sessionsTrend = previous && previous.totalSessions > 0
    ? ((totalSessions - previous.totalSessions) / previous.totalSessions) * 100
    : undefined;

  return (
    <StatCardGroup columns={4}>
      <StatCard
        label="Conversão"
        value={totalSessions ? overallConversion.toFixed(1).replace(".", ",") : "—"}
        suffix={totalSessions ? "%" : undefined}
        note={convTrend === undefined ? undefined : (convTrend >= 0 ? "+" : "") + convTrend.toFixed(1) + " p.p. vs. período anterior"}
        icon={<TrendingUp size={16} />}
        accent="var(--color-brand)"
      />
      <StatCard
        label="Sessões"
        value={totalSessions}
        trend={sessionsTrend}
        icon={<Users size={16} />}
      />
      <StatCard
        label="Maior abandono"
        value={totalSessions && transitions.length ? `${biggestDropOff.toFixed(0)}%` : "—"}
        icon={<AlertTriangle size={16} />}
        accent={biggestDropOff > 50 ? "var(--color-error)" : undefined}
      />
      <StatCard
        label="Tempo entre etapas"
        note="Soma dos tempos médios medidos"
        value={avgTimeStr}
        icon={<Clock size={16} />}
      />
    </StatCardGroup>
  );
}
