import React, { useRef, useState } from "react";
import { Search } from "lucide-react";
import { useApiInstance } from "../../hooks/useApi.js";
import { Button } from "../../components/Button.js";
import { FormField } from "../../components/FormField.js";
import type { TenantOrderDetail } from "../../api/types.js";

export function WhatsAppOrderLookup({ apiBaseUrl }: { apiBaseUrl: string }) {
  const api = useApiInstance(apiBaseUrl);
  const [id, setId] = useState("");
  const [order, setOrder] = useState<TenantOrderDetail>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  async function find(event: React.FormEvent) {
    event.preventDefault();
    if (pending.current || !id.trim()) return;
    pending.current = true;
    setBusy(true);
    setError("");
    setOrder(undefined);
    try {
      const result = await api.getOrderDetail(id.trim());
      if (result.id !== id.trim()) throw Error("order_mismatch");
      setOrder(result);
    } catch {
      setError(
        "Não foi possível consultar o pedido nesta loja. Confira o identificador e tente novamente."
      );
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return (
    <section className="panel whatsapp-seller__panel wa-order">
      <h2>Consultar pedido da loja</h2>
      <p>Confira o pagamento e o rastreio antes de responder ao cliente.</p>
      <form onSubmit={find} aria-busy={busy}>
        <FormField
          label="ID interno do pedido"
          placeholder="Cole o identificador do pedido"
          value={id}
          maxLength={128}
          disabled={busy}
          onChange={(value) => {
            setId(value);
            setOrder(undefined);
            setError("");
          }}
        />
        <Button type="submit" disabled={!id.trim() || busy} loading={busy}>
          {!busy && <Search size={16} aria-hidden="true" />}
          {error ? "Consultar novamente" : "Consultar pedido"}
        </Button>
      </form>
      {error && <p role="alert">{error}</p>}
      {order && (
        <div role="status" className="wa-order__result">
          <strong>Pedido {order.external_order_id}</strong>
          <p data-paid={Boolean(order.paid_at && !order.cancelled_at)}>
            {order.cancelled_at
              ? "Cancelado"
              : order.paid_at
              ? "Pagamento confirmado"
              : "Pagamento sem confirmação"}{" "}
            ·{" "}
            {new Intl.NumberFormat("pt-BR", {
              style: "currency",
              currency: order.currency,
            }).format(order.total / 100)}
          </p>
          <p>
            {order.tracking_code
              ? "Rastreio " + order.tracking_code
              : "Sem código de rastreio"}
          </p>
        </div>
      )}
      <details>
        <summary>Como funciona uma compra pelo WhatsApp?</summary>
        <p>
          Transforme conversas em pedidos com a ajuda do atendimento da loja.
        </p>
        <ol>
          <li>
            O cliente escolhe os produtos na conversa e confere o carrinho.
          </li>
          <li>
            Ele finaliza a compra no checkout ou pelo link de pagamento
            disponível.
          </li>
          <li>
            Confirme o pagamento no pedido antes do envio. As atualizações por
            WhatsApp dependem de modelos aprovados pela Meta.
          </li>
        </ol>
      </details>
    </section>
  );
}
