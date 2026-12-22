import type { ConversionView, ConversionAction } from "@zyon/shared-types";
import ConversionBenefits from "./ConversionBenefits";
import ConversionPromotion, { type Respond } from "./ConversionPromotion";

export default function ConversionPanel({ view, respond, expose }: { view?: ConversionView; respond: Respond; expose?: (action: ConversionAction) => void }) {
  if (!view || !(view.review || view.payment?.length || view.action || view.savingsCents ||
    view.shipping?.gapCents || view.shipping?.state === "applied" || view.cashback?.gapCents || view.cashback?.projectedCents)) return null;
  return <section aria-label="Benefícios da compra" style={{
    display: "grid", gap: 12, padding: 16, border: "1px solid var(--bd, #ddd)", borderRadius: 16,
    background: "var(--card)", color: "var(--tx)", fontSize: 14, lineHeight: 1.5, overflowWrap: "anywhere",
  }}>
    <ConversionBenefits view={view} />
    {view.payment?.map(term => <span key={term}>{term}</span>)}
    {view.review && <blockquote style={{ margin: 0, paddingLeft: 12, borderLeft: "3px solid var(--aacp-accent, #0f766e)" }}>
      <small>Avaliação de cliente{view.review.productName && " · " + view.review.productName}</small><br />“{view.review.text}”
    </blockquote>}
    {view.action && <ConversionPromotion action={view.action} countdown={view.countdown} respond={respond} expose={expose} />}
  </section>;
}
