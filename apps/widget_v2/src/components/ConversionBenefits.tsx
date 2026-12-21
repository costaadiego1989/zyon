import type { ConversionProgress, ConversionView } from "@zyon/shared-types";

export const money = (cents: number) =>
  (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

function Progress({ target, label }: { target?: ConversionProgress; label: string }) {
  if (!target?.gapCents) return null;
  return <div>
    Faltam <strong>{money(target.gapCents)}</strong> para {label}
    <progress aria-label={label} value={target.eligibleCents} max={target.minimumCents}
      style={{ display: "block", width: "100%", height: 9, marginTop: 5, accentColor: "var(--aacp-accent, #0f766e)" }} />
  </div>;
}

export default function ConversionBenefits({ view }: { view: ConversionView }) {
  return <div role="status" style={{ display: "grid", gap: 8 }}>
    <Progress target={view.shipping} label="frete grátis" />
    <Progress target={view.cashback} label="ganhar cashback" />
    {view.shipping?.state === "applied" && <strong>Frete grátis aplicado</strong>}
    {!!view.savingsCents && <div>Economia nesta compra <strong>{money(view.savingsCents)}</strong></div>}
    {!!view.cashback?.projectedCents && <div>Cashback previsto <strong>{money(view.cashback.projectedCents)}</strong> para usar depois</div>}
  </div>;
}
