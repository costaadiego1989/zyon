"use client";
import { useEffect, useState } from "react";
import { API_BASE } from "@/lib/services/http";
import styles from "./OrdersTab.module.css";
type Product = { id: string; name: string; status: string; expiresAt: string; url?: string };
export function DigitalOrderDownloads({ merchantId, orderId, buyerToken }: { merchantId: string; orderId: string; buyerToken: string }) {
  const [products, setProducts] = useState<Product[] | null>(null);
  const [error, setError] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    setProducts(null); setError(false);
    void fetch(`${API_BASE}/buyer/me/orders/${encodeURIComponent(orderId)}/digital-access?${new URLSearchParams({ merchant_id: merchantId })}`, {
      headers: { Authorization: `Bearer ${buyerToken}` }, cache: "no-store", signal: abort.signal,
    }).then(async response => {
      if (!response.ok) throw new Error("digital_access_failed");
      const body = await response.json();
      if (!Array.isArray(body.products)) throw new Error("digital_access_invalid");
      if (!abort.signal.aborted) setProducts(body.products);
    }).catch(() => { if (!abort.signal.aborted) setError(true); });
    return () => abort.abort();
  }, [merchantId, orderId, buyerToken, revision]);
  if (error) return <div role="status"><p>Não foi possível consultar os downloads deste pedido.</p><button type="button" className={styles.button} onClick={() => setRevision(value => value + 1)}>Tentar novamente</button></div>;
  if (!products?.length) return null;
  return <section aria-label="Produtos digitais"><h4>Seus produtos digitais</h4>{products.map(product => <div key={product.id} style={{ marginBlock: 12 }}>
    <strong>{product.name}</strong>
    <p className={styles.note}>{product.status === "available" ? `Disponível até ${new Date(product.expiresAt).toLocaleDateString("pt-BR")}` : product.status === "expired" ? "O prazo de acesso terminou. Entre em contato com a loja." : "Acesso indisponível. Entre em contato com a loja."}</p>
    {product.status === "available" && product.url && <a className={styles.button} href={product.url} target="_blank" rel="noopener noreferrer">Baixar produto digital</a>}
  </div>)}</section>;
}
