import React, { useRef, useState } from "react";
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
    <section className="panel whatsapp-seller__panel">
      <h2>Consultar pedido da loja</h2>
      <form onSubmit={find}>
        <FormField
          label="ID interno do pedido"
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
          {error ? "Consultar novamente" : "Consultar pedido"}
        </Button>
      </form>
      {error && <p role="alert">{error}</p>}
      {order && (
        <div role="status">
          <strong>Pedido {order.external_order_id}</strong>
          <p>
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
          {order.tracking_code && <p>Rastreio {order.tracking_code}</p>}
        </div>
      )}
    </section>
  );
}
