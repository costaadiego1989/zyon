import type { MerchantProfile } from "../../../api-client.js";
import { canAccessTab } from "../../../lib/auth/permissions.js";
import { rangeFor } from "../../finance/period.js";
import { ConversionMetrics } from "../../finance/ConversionMetrics.js";
import { ApiContext } from "../../../hooks/useApi.js";
import { ConversionPreview } from "./ConversionPreview.js";
import React, { useEffect, useState } from "react";
import { SlidersHorizontal, Sparkles } from "lucide-react";
import {
  conversionChannels,
  conversionFeatures,
  type ConversionChannel,
  type ConversionSettings as Settings,
  type ConversionStrategy,
  type ConversionFeature,
} from "@zyon/shared-types";
import { Button } from "../../../components/Button.js";
import { SectionRail } from "./SectionRail.js";
import { SettingRow } from "./SettingRow.js";
import { ToggleSwitch } from "./ToggleSwitch.js";
import { applyStrategyToBoth, conversionPolicy, editConversion, recommendConversion } from "../lib/draft.js";

const strategies: Record<ConversionStrategy, string> = {
  savings: "Maior economia para o cliente",
  balanced: "Equilíbrio entre benefício, chance de compra e rentabilidade",
  ticket: "Maior ticket médio",
};
const names = { storefront: "Vitrine", whatsapp: "WhatsApp" };
const resources: Record<ConversionFeature, { title: string; description: string; route?: string; link?: string }> =
  {
    coupon: {
      title: "Banner com cupom",
      description: "Oferece um cupom válido para o pedido. O cliente escolhe se quer aplicar.",
      route: "coupons",
      link: "Configurar cupons",
    },
    countdown: {
      title: "Contador",
      description: "Mostra o tempo restante apenas quando a oferta tem prazo definido.",
      route: "coupons",
      link: "Revisar prazos",
    },
    shipping: {
      title: "Progresso de frete grátis",
      description: "Informa quanto falta para atingir o mínimo, quando o destino está coberto.",
      route: "delivery",
      link: "Configurar frete",
    },
    reviews: {
      title: "Avaliações",
      description: "Exibe a opinião aprovada de um comprador verificado sobre o produto.",
      route: "reviews",
      link: "Revisar avaliações",
    },
    complement: {
      title: "Produto complementar",
      description: "Sugere um item disponível antes do pagamento. A inclusão exige aceite.",
      route: "cross-sell",
      link: "Configurar produtos complementares",
    },
    payment: {
      title: "Benefícios de pagamento",
      description: "Destaca Pix e parcelamento quando estiverem disponíveis para o pedido.",
      route: "payment-connections",
      link: "Configurar pagamentos",
    },
    cashback: {
      title: "Progresso de cashback",
      description: "Indica o mínimo para ganhar crédito e o valor previsto para uma próxima compra.",
      route: "cashback",
      link: "Configurar cashback",
    },
    savings: {
      title: "Economia total",
      description: "Soma os descontos aplicados aos produtos e ao frete. O cashback futuro aparece separado.",
    },
  };

export function ConversionSettings({
  me,
  value,
  onChange,
  disabled,
}: {
  me?: MerchantProfile | null;
  value: Settings;
  onChange: (settings: Settings) => void;
  disabled: boolean;
}) {
  const api = React.useContext(ApiContext);
  const [period] = useState(() => rangeFor("30d"));
  const [channel, setChannel] = useState<ConversionChannel>("storefront");
  const policy = conversionPolicy(value, channel);
  const [notice, setNotice] = useState("");
  useEffect(() => { if (disabled) setNotice(""); }, [disabled]);
  return (
    <>
      {api && me?.role && canAccessTab(me.role, "finance") && (
        <ConversionMetrics key={me.id} api={api} merchantId={me.id} {...period} />
      )}
      <SectionRail
        icon={<Sparkles size={16} />}
        title="Conversão inteligente"
        desc="Escolha como priorizar a oferta antes do pagamento. Cada canal tem sua própria configuração."
      >
        <div role="group" aria-label="Canal" style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          {conversionChannels.map((key) => (
            <Button
              key={key}
              size="sm"
              variant={key === channel ? "primary" : "outline"}
              aria-pressed={key === channel}
              onClick={() => {
                setChannel(key);
                setNotice("");
              }}
            >
              {names[key]}
            </Button>
          ))}
        </div>
        <SettingRow
          id="conversion-intelligent"
          title="Seleção inteligente"
          desc="Escolhe uma oferta de acordo com a estratégia, o estoque, a margem e as regras da loja."
          control={
            <ToggleSwitch
              id="conversion-intelligent"
              checked={policy.intelligent}
              disabled={disabled}
              onChange={(intelligent) => onChange(editConversion(value, channel, { intelligent }))}
            />
          }
        />
        <fieldset style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }} disabled={disabled}>
          <legend style={{ padding: 0, fontWeight: 600 }}>Estratégia · {names[channel]}</legend>
          {Object.entries(strategies).map(([key, label]) => (
            <label
              key={key}
              className="cfg-conversion-strategy"
            >
              <input
                type="radio"
                name="conversion-strategy"
                value={key}
                checked={key === policy.strategy}
                onChange={() => {
                  setNotice("");
                  onChange(editConversion(value, channel, { strategy: key as ConversionStrategy }));
                }}
              />
              <span>{label}</span>
            </label>
          ))}
        </fieldset>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
          <Button
            size="sm"
            variant="outline"
            disabled={disabled}
            onClick={() => {
              onChange(applyStrategyToBoth(value, channel));
              setNotice("Estratégia aplicada à vitrine e ao WhatsApp. Salve para confirmar.");
            }}
          >
            Aplicar aos dois canais
          </Button>
          <Button
            size="sm"
            disabled={disabled}
            onClick={() => {
              onChange(recommendConversion(value, channel));
              setNotice("Seleção inteligente e oito recursos ativados neste canal. Salve para confirmar.");
            }}
          >
            Ativar recomendados
          </Button>
        </div>
        {api && !disabled && (
          <ConversionPreview value={value} initialChannel={channel} simulate={api.previewConversion} />
        )}
        {notice && (
          <div className="cfg-help" role="status">
            {notice}
          </div>
        )}
      </SectionRail>
      <SectionRail
        icon={<SlidersHorizontal size={16} />}
        title={"Recursos · " + names[channel]}
        desc="Os recursos só aparecem quando o pedido atende às condições da loja. Use os links para configurar uma regra que falta."
      >
        <div className="cfg-rows">
          {conversionFeatures.map((key) => {
            const item = resources[key],
              id = "conversion-" + key;
            return (
              <div className="cfg-row" key={key}>
                <div className="cfg-row-text">
                  <strong id={id}>{item.title}</strong>
                  <span>{item.description}</span>
                  {item.route && (
                    <a
                      style={{
                        alignSelf: "flex-start",
                        fontSize: "0.85rem",
                        textDecoration: "underline",
                        textUnderlineOffset: 3,
                      }}
                      href={"#" + item.route}
                    >
                      {item.link}
                    </a>
                  )}
                </div>
                <div className="cfg-row-control">
                  <ToggleSwitch
                    id={id}
                    disabled={disabled}
                    checked={policy.features[key]}
                    onChange={(enabled) => {
                      setNotice("");
                      onChange(
                        editConversion(value, channel, { features: { ...policy.features, [key]: enabled } })
                      );
                    }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </SectionRail>
    </>
  );
}
