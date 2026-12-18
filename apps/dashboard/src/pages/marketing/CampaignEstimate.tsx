import React, { useId, useState } from "react";
import { ExternalLink } from "lucide-react";
import { Modal } from "../../components/Modal.js";
import { Button } from "../../components/Button.js";
import { WHATSAPP_META_PRICING_URL } from "../../lib/whatsapp-billing.js";
import { marketingMoney } from "./marketing-format.js";
import "./meta-guide.css";

// Snapshot of Meta's calculator for market BR, currency BRL, first volume tier.
// Update the consultation date and all four rates together.
export const brazilRates = {
  consulted: "18/12/2026",
  marketing: "0,3217",
  utility: "0,0350",
  authentication: "0,0350",
  service: "0,0350",
  freeServiceMessages: 1000,
} as const;

export function RateSource() {
  return <div className="meta-guide__source">
    <span>Brasil · Tarifas consultadas em {brazilRates.consulted}</span>
    <a href={WHATSAPP_META_PRICING_URL} target="_blank" rel="noopener noreferrer">
      Ver tarifas da Meta <ExternalLink size={15} aria-hidden="true" />
    </a>
  </div>;
}

function useEstimate(initialRate: string, service = false) {
  const [quantity, setQuantity] = useState("100");
  const [used, setUsed] = useState("0");
  const [rate, setRate] = useState(initialRate);
  const remaining = service ? Math.max(0, brazilRates.freeServiceMessages - Number(used)) : 0;
  const charged = Math.max(0, Number(quantity) - remaining);
  const validRate = /^\d{1,3}([.,]\d{1,6})?$/.test(rate) && Number(rate.replace(",", ".")) > 0;
  const error = !/^[1-9]\d{0,5}$/.test(quantity) ? "Informe uma quantidade de 1 a 999.999."
    : service && !/^\d{1,9}$/.test(used) ? "Informe quantas mensagens de atendimento já foram entregues neste mês."
    : !validRate ? "Informe a tarifa em reais, de 0,000001 a 999,999999." : "";
  // Keep sub-cent rates until the final total. Campaign limits use whole cents per message.
  const [whole, fraction = ""] = rate.split(/[,.]/);
  const millionths = validRate ? Number(whole + fraction.padEnd(6, "0")) : 0;
  const cents = Math.round(charged * millionths / 10000);
  const unitCents = Math.ceil(millionths / 10000);
  const budgetCents = unitCents * charged;
  return { quantity, setQuantity, used, setUsed, rate, setRate, service, charged, cents, unitCents, budgetCents, error };
}

function EstimateFields({ estimate }: { estimate: ReturnType<typeof useEstimate> }) {
  const hint = useId();
  const { quantity, setQuantity, used, setUsed, rate, setRate, service, charged, cents, error } = estimate;
  return <>
    {service && <label className="meta-guide__used">Entregas de atendimento já feitas neste mês pelo mesmo número
      <input inputMode="numeric" value={used} onChange={e => setUsed(e.target.value)} aria-describedby={hint} />
    </label>}
    <div className="meta-guide__inputs">
      <label>Mensagens entregues
        <input inputMode="numeric" value={quantity} onChange={e => setQuantity(e.target.value)} aria-describedby={hint} />
      </label>
      <label>Tarifa por entrega (R$)
        <input inputMode="decimal" value={rate} onChange={e => setRate(e.target.value)} aria-describedby={hint} />
      </label>
      <output aria-live="polite">Total estimado da Meta
        <strong>{error ? "—" : charged && cents === 0 ? "Menos de R$ 0,01" : marketingMoney(cents)}</strong>
      </output>
    </div>
    <p id={hint} role="status">{error || (service
      ? `Entregas cobradas nesta estimativa: ${charged.toLocaleString("pt-BR")}. A franquia é mensal por número.`
      : "A tarifa é editável. Confira o país do destinatário e a faixa de volume na Meta. O total não inclui taxas do provedor.")}</p>
  </>;
}

export function CategoryEstimate({ rate, service }: { rate: string; service: boolean }) {
  const estimate = useEstimate(rate, service);
  return <EstimateFields estimate={estimate} />;
}

export function CampaignEstimate({ onClose, onApply }: {
  onClose: () => void;
  onApply: (budget: string, unit: string) => void;
}) {
  const estimate = useEstimate(brazilRates.marketing);
  const { unitCents, budgetCents, error } = estimate;
  const tooLarge = budgetCents > 2147483647;
  const decimal = (cents: number) => (cents / 100).toFixed(2).replace(".", ",");
  return <Modal isOpen title="Estimar custo da campanha" presentation="drawer"
    subtitle="WhatsApp · Marketing" onClose={onClose}
    footer={<>
      <Button type="button" variant="outline" onClick={onClose}>Cancelar</Button>
      <Button type="button" disabled={!!error || tooLarge}
        onClick={() => onApply(decimal(budgetCents), decimal(unitCents))}>Aplicar estimativa</Button>
    </>}>
    <div className="meta-guide campaign-estimate">
      <RateSource />
      <div className="meta-guide__estimate">
        <EstimateFields estimate={estimate} />
      </div>
      {!error && (tooLarge ? <p role="alert">Reduza a quantidade para caber no limite da campanha.</p> :
        <p className="campaign-estimate__limit"><strong>Limite sugerido de {marketingMoney(budgetCents)}</strong><br />
          Como a campanha aceita centavos inteiros, usamos {marketingMoney(unitCents)} por mensagem, arredondando para cima quando necessário.</p>)}
      <p>Aplicar substitui o limite e o custo por mensagem no rascunho. Você ainda pode ajustá-los antes de salvar. Nenhuma mensagem será enviada.</p>
    </div>
  </Modal>;
}
