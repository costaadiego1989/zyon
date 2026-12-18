import React from "react";
import { brazilRates } from "./CampaignEstimate.js";
import { CreditCard, ExternalLink } from "lucide-react";
import {
  WHATSAPP_META_BILLING_URL,
  WHATSAPP_META_PRICING_URL,
} from "../../lib/whatsapp-billing.js";

export function MarketingBillingNotice() {
  return (
    <aside
      className="marketing-billing-notice"
      aria-label="Cobrança de promoções pelo WhatsApp"
    >
      <div>
        <h3>Cobrança da Meta <CreditCard size={18} aria-hidden="true" /></h3>
        <div className="meta-guide__rate">
          <span className="meta-guide__price">R$ {brazilRates.marketing}</span>
          <span>por mensagem de Marketing entregue no Brasil</span>
        </div>
        <p>Tarifa consultada em {brazilRates.consulted}. Confira se houve alteração.</p>
        <p>
          A Meta pode cobrar por mensagem promocional entregue. Esse valor é
          separado da assinatura Zyon.
        </p>
        <div className="marketing-billing-notice__actions">
          <a
            className="zyn-btn zyn-btn--outline zyn-btn--sm"
            href={WHATSAPP_META_BILLING_URL}
            target="_blank"
            rel="noopener noreferrer"
          >
            <span className="zyn-btn__label">
              Vincular ou gerenciar cartão na Meta{" "}
              <ExternalLink size={15} aria-hidden="true" />
            </span>
          </a>
          <a
            href={WHATSAPP_META_PRICING_URL}
            target="_blank"
            rel="noopener noreferrer"
          >
            Consultar tarifas
          </a>
        </div>
        <p className="marketing-billing-notice__hint">
          Na Meta, selecione a conta WhatsApp Business desta loja e confira as
          formas de pagamento. Só a Meta confirma o vínculo do cartão.
        </p>
      </div>
    </aside>
  );
}
