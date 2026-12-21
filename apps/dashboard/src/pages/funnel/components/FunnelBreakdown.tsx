import type { JourneyMetrics } from "@zyon/shared-types";
import { journeyPercent } from "./FunnelMetrics.js";
import { EmptyState } from "../../../components/EmptyState.js";
import React from "react";
import { SectionHeader } from "../../../components/SectionHeader.js";
import type { FunnelSegment } from "../useFunnelPage.js";

interface FunnelBreakdownProps {
  breakdowns: Record<string, FunnelSegment | JourneyMetrics>;
  dimension: string;
}

const DIMENSION_LABELS: Record<string, string> = {
  device: "dispositivo",
  buyer_type: "tipo de comprador",
  payment_method: "pagamento",
};

const SEGMENT_LABELS: Record<string, string> = {
  unknown: "Não informado",
  mobile: "Celular",
  desktop: "Computador",
  tablet: "Tablet",
  new: "Novo",
  returning: "Recorrente",
  pix: "PIX",
  card: "Cartão",
  credit_card: "Cartão",
  boleto: "Boleto",
  crypto: "Criptomoeda (USDC)",
};

export function FunnelBreakdown({ breakdowns, dimension }: FunnelBreakdownProps): React.ReactElement {
  const entries = Object.entries(breakdowns);

  return (
    <div className="fnl-breakdown-card">
      <SectionHeader
        variant="secondary"
        title={`Por ${DIMENSION_LABELS[dimension] ?? dimension}`}
      />
      {!entries.length ? <EmptyState title="Sem dados para esta segmentação" description="Tente outra segmentação ou um período com mais sessões." /> : <div className="fnl-breakdown-items">
        {entries.map(([key, segment]) => {
          const rate = "conversionPercent" in segment ? segment.conversionPercent : segment.overallConversion;
          return (
          <div key={key} className="fnl-breakdown-item">
            <div className="fnl-breakdown-item-head">
              <span className="fnl-breakdown-item-name">
                {SEGMENT_LABELS[key] ?? key}
              </span>
              <span className="fnl-breakdown-item-value">
                {journeyPercent(rate)}
              </span>
            </div>
            {"totalJourneys" in segment && <p className="funnel-reading-note">
              {segment.convertedJourneys} de {segment.totalJourneys} jornadas
            </p>}
            <div className="fnl-breakdown-track">
              <div
                className="fnl-breakdown-fill"
                style={{ width: `${Math.max(0, Math.min(rate ?? 0, 100))}%` }}
              />
            </div>
          </div>
        );})}
      </div>}
    </div>
  );
}
