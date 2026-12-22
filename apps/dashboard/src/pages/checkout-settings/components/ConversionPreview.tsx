import React, { useState, useEffect } from "react";
import type {
  ConversionSettings,
  ConversionChannel,
  ConversionPreviewRequest,
  ConversionPreviewResult,
} from "@zyon/shared-types";
import { Package } from "lucide-react";
import "./preview-cart.css";
import { Button } from "../../../components/Button.js";
import { conversionPolicy } from "../lib/draft.js";

type Props = {
  value: ConversionSettings;
  initialChannel: ConversionChannel;
  simulate: (request: ConversionPreviewRequest) => Promise<ConversionPreviewResult>;
};
const money = (n: number) => (n / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

function CartThumbnail({ url }: { url?: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <div className="preview-cart__image" aria-hidden="true">
      {url && !failed ? (
        <img src={url} alt="" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
      ) : <Package size={22} strokeWidth={1.5} />}
    </div>
  );
}

export function ConversionPreview(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <div style={{ display: "grid", gap: 12, justifyItems: "start", minWidth: 0 }}>
      <Button size="sm" variant="outline" onClick={() => setOpen(!open)}>
        {open ? "Fechar prévia" : "Abrir prévia"}
      </Button>
      {open && <Simulator key={JSON.stringify([props.initialChannel, props.value])} {...props} />}
    </div>
  );
}

function Simulator({ value, initialChannel, simulate }: Props) {
  const [selection, select] = useState<Omit<ConversionPreviewRequest, "policy">>({
    channel: initialChannel,
    quantity: 1,
  });
  const [result, setResult] = useState<ConversionPreviewResult>();
  const [error, setError] = useState(false);
  const { channel, quantity, acceptedOffer } = selection;
  const chat = channel === "whatsapp";
  const change = (next: typeof selection) => {
    setResult(undefined);
    setError(false);
    select(next);
  };
  useEffect(() => {
    let active = true;
    void simulate({ ...selection, policy: conversionPolicy(value, selection.channel) }).then(
      (data) => {
        if (active) setResult(data);
      },
      () => {
        if (active) setError(true);
      }
    );
    return () => {
      active = false;
    };
  }, [selection, simulate, value]);
  const { view, items, products, totalCents } = result ?? {};
  const current = products?.find((p) => p.variantId === items?.[0]?.variantId);
  const action = view?.action;
  const [declined, decline] = useState<string>();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!action?.expiresAt) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [action]);
  const seconds = action?.expiresAt ? Math.ceil((Date.parse(action.expiresAt) - now) / 1000) : undefined;
  return (
    <section
      aria-label="Prévia da compra"
      style={{
        display: "grid",
        gap: 12,
        width: "100%",
        maxWidth: 520,
        fontFamily: "var(--font-sans, sans-serif)",
        overflowWrap: "anywhere",
        padding: 16,
        border: "1px solid var(--border, #ddd)",
        borderRadius: 14,
        boxSizing: "border-box",
      }}
    >
      <strong>{chat ? "Conversa simulada · WhatsApp" : "Checkout da vitrine"}</strong>
      <small>Usa o rascunho. Nenhum pedido ou mensagem será enviado.</small>
      <Button
        size="sm"
        variant="outline"
        onClick={() =>
          change({ channel: chat ? "storefront" : "whatsapp", variantId: current?.variantId, quantity })
        }
      >
        {chat ? "Simular vitrine" : "Simular WhatsApp"}
      </Button>
      {error ? (
        <>
          <span role="alert">Não foi possível carregar a prévia.</span>
          <Button size="sm" onClick={() => change({ ...selection })}>
            Tentar novamente
          </Button>
        </>
      ) : !result ? (
        <span role="status">Carregando prévia…</span>
      ) : !current ? (
        <span>Para simular, cadastre um produto disponível.</span>
      ) : (
        <>
          <select
            aria-label="Produto da simulação"
            style={{ width: "100%", minWidth: 0, padding: 8 }}
            value={current.variantId}
            onChange={(e) => change({ channel, quantity: 1, variantId: e.target.value })}
          >
            {products?.map((p) => (
              <option key={p.variantId} value={p.variantId}>
                {p.name} · {p.sku}
              </option>
            ))}
          </select>
          <div
            aria-live="polite"
            style={{
              display: "grid",
              gap: 8,
              background: chat ? "rgba(16,185,129,.10)" : undefined,
              borderRadius: 12,
              padding: chat ? 12 : 0,
            }}
          >
            {chat && (
              <small style={{ justifySelf: "end" }}>
                {acceptedOffer ? "Você pediu para aplicar a oferta." : "Você pediu o resumo da compra."}
              </small>
            )}
            <div className="preview-cart">
              <strong>Confira seu carrinho</strong>
              <ul>
                {items?.map((item, index) => (
                  <li key={item.variantId}>
                    <CartThumbnail key={item.imageUrl} url={item.imageUrl} />
                    <div className="preview-cart__details">
                      <strong>{item.quantity} × {item.name}</strong>
                      {index === 0 ? (
                        <div className="preview-cart__quantity">
                          <button type="button" aria-description="Diminuir quantidade" title="Diminuir quantidade" disabled={quantity === 1}
                            onClick={() => change({ channel, variantId: current.variantId, quantity: quantity - 1 })}>−</button>
                          <span>{quantity}</span>
                          <button type="button" aria-description="Aumentar quantidade" title="Aumentar quantidade" disabled={quantity >= current.available}
                            onClick={() => change({ channel, variantId: current.variantId, quantity: quantity + 1 })}>+</button>
                        </div>
                      ) : <small>Complemento</small>}
                    </div>
                    <strong className="preview-cart__price">{money(item.priceCents * item.quantity)}</strong>
                  </li>
                ))}
              </ul>
              <div className="preview-cart__total">Total sem frete <strong>{money(totalCents!)}</strong></div>
            </div>
            {!!view?.savingsCents && <span>Economia de {money(view.savingsCents)}</span>}
            {!!view?.shipping?.gapCents && (
              <span>Faltam {money(view.shipping.gapCents)} para frete grátis</span>
            )}
            {!!view?.cashback?.gapCents && (
              <span>Faltam {money(view.cashback.gapCents)} para ganhar cashback</span>
            )}
            {!!view?.cashback?.projectedCents && (
              <span>Cashback futuro de {money(view.cashback.projectedCents)}</span>
            )}
            {view?.payment?.join(" · ")}
            {view?.review && (
              <span>
                Avaliação de {view.review.productName} · “{view.review.text}”
              </span>
            )}
            {action && declined !== action.offerId && (seconds === undefined || seconds > 0) && (
              <>
                <span>
                  {action.kind === "coupon"
                    ? action.code + " · " + action.benefit
                    : action.name + " por " + money(action.priceCents)}
                </span>
                {view?.countdown && seconds !== undefined && <small>Restam {seconds} s</small>}
                <Button
                  size="sm"
                  onClick={() =>
                    change({ ...selection, variantId: current.variantId, acceptedOffer: action.offerId })
                  }
                >
                  {action.kind === "coupon" ? "Aplicar cupom" : "Adicionar"}
                </Button>
                <Button size="sm" variant="outline" onClick={() => decline(action.offerId)}>
                  Agora não
                </Button>
              </>
            )}
          </div>
        </>
      )}
    </section>
  );
}
