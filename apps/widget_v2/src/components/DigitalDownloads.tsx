import { useEffect, useState } from "react";
import { useCheckoutStore } from "@/store/checkout-store";
type Product = { id: string; name: string; status: string; expiresAt: string; url?: string };
export function DigitalDownloads() {
  const api = useCheckoutStore(state => state.api);
  const intentId = useCheckoutStore(state => state.paymentIntent?.intent_id);
  const [products, setProducts] = useState<Product[]>([]);
  const [error, setError] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!api || !intentId) return;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempts = 0;
    setProducts([]); setError(false);
    const load = async () => {
      try {
        const result = await api.getDigitalAccess(intentId, abort.signal);
        if (abort.signal.aborted) return;
        setProducts(result.products); setError(false);
        // Payment confirmation can precede the transactional order projection.
        if (!result.products.length && ++attempts < 10) timer = setTimeout(load, 2000);
      } catch {
        if (!abort.signal.aborted) setError(true);
      }
    };
    void load();
    return () => { abort.abort(); if (timer) clearTimeout(timer); };
  }, [api, intentId, revision]);
  if (error) return <div role="status"><p>Não foi possível consultar os downloads.</p><button type="button" onClick={() => setRevision(value => value + 1)}>Tentar novamente</button></div>;
  if (!products.length) return null;
  return <section aria-label="Produtos digitais" style={{ width: "100%", maxWidth: 400, padding: 16, border: "1px solid var(--bd)", borderRadius: 12, color: "var(--tx)" }}>
    <h3 style={{ marginTop: 0 }}>Seu acesso digital</h3>
    {products.map(product => <div key={product.id} style={{ marginBlock: 12 }}><strong>{product.name}</strong>
      <p style={{ fontSize: 13, color: "var(--mut)" }}>{product.status === "available" ? `Disponível até ${new Date(product.expiresAt).toLocaleDateString("pt-BR")}` : product.status === "expired" ? "O prazo de acesso terminou." : "Acesso indisponível. Entre em contato com a loja."}</p>
      {product.status === "available" && product.url && <a href={product.url} target="_blank" rel="noopener noreferrer" style={{ display: "inline-block", padding: "12px 18px", borderRadius: 10, background: "var(--ac, #0f766e)", color: "#fff", fontWeight: 700, textDecoration: "none" }}>Baixar produto digital</a>}
    </div>)}
  </section>;
}
