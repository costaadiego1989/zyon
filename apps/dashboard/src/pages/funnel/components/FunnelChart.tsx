import type { JourneyMetrics, JourneySegment } from "@zyon/shared-types";
import { SectionHeader } from "../../../components/SectionHeader.js";
import { FunnelDiagram } from "../../../components/FunnelDiagram.js";
import type { FunnelStep, FunnelTransition } from "../useFunnelPage.js";

type Props = { steps: FunnelStep[]; transitions: FunnelTransition[] }
  | { metrics: JourneyMetrics; abandonment?: JourneySegment["abandonment"] };

const percent = (value: number | null) => value == null ? "—" :
  value.toLocaleString("pt-BR", { maximumFractionDigits: 1 }) + "%";

export function FunnelChart(props: Props) {
  const { steps, transitions } = "metrics" in props ? props.metrics : props;
  const legacyConversion = steps.find(step => step.name === "order_completed") ??
    steps.find(step => step.name === "auth_registration_completed");
  const stages = steps.map(step => {
    const transition = transitions.find(item => item.from === step.name);
    const next = steps.find(item => item.name === transition?.to);
    let detail;
    if (transition && next) {
      if ("advanced" in transition) {
        detail = "Avanço para " + next.label.toLocaleLowerCase("pt-BR") + " · " + percent(transition.rate);
      } else if (step.count > next.count && transition.dropOff > 0) {
        detail = transition.dropOff.toFixed(0) + "% saiu antes de " + next.label.toLocaleLowerCase("pt-BR");
      }
    }
    return { key: step.name, label: step.label, value: step.count, share: step.percentage, detail };
  });
  const complementary = new Set(["coupon_applied", "payment_failed", "login_completed"]);
  const gap = "metrics" in props ? props.metrics.bottleneck : null;
  const label = (key: string) => steps.find(step => step.name === key)?.label;
  return (
    <section className="fnl-chart-card">
      <SectionHeader variant="secondary" title="Etapas da jornada"
        trailing={legacyConversion && <span className="fnl-chart-conversion">
          {legacyConversion.percentage?.toFixed(1)}% conversão
        </span>} />
      {"metrics" in props && <p className="funnel-reading-note">
        Cada etapa conta jornadas com o evento registrado. O cliente pode pular etapas.
      </p>}
      <FunnelDiagram
        label="Funil da jornada"
        scale="value"
        stages={stages.filter(stage => !complementary.has(stage.key))}
        outcomes={stages.filter(stage => complementary.has(stage.key))}
        supportingLabel="Eventos complementares"
      />
      {"metrics" in props && <section className="journey-diagnosis" aria-label="Diagnóstico da jornada">
        {gap && <p>Menor avanço de <strong>{label(gap.from)}</strong> para <strong>{label(gap.to)}</strong>.
          {" "}{percent(gap.dropOff)} sem essa transição registrada.</p>}
        {props.abandonment && <dl>
          <div><dt>Saídas inferidas</dt><dd>{props.abandonment.inferredExits}</dd>
            <dd>Adicionaram ao carrinho sem iniciar checkout nem pagar.</dd></div>
          <div><dt>Carrinhos recuperáveis</dt><dd>{props.abandonment.recoverableCarts}</dd>
            <dd>Atendem aos critérios para recuperação.</dd></div>
        </dl>}
      </section>}
    </section>
  );
}
