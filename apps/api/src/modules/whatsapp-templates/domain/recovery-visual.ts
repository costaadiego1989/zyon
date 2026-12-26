/** Each media companion belongs to exactly one approved text revision. */
export function recoveryVisualModel(name: string, body: string) {
  const text = "🛒 *Seu carrinho*\n{{1}}\n*Subtotal dos produtos* · {{2}}\n\n" + body.replace(/\{\{(\d+)\}\}/g, (_, n) => "{{" + (Number(n) + 2) + "}}");
  if (!/^[a-z0-9_]{1,490}$/.test(name) || !body.trim() || text.length > 1024) return;
  return { name: name + "_visual_v1", text };
}

export function visualReview(name: string, body: string, samples: Record<string, string>, headerHandle: string) {
  const model = recoveryVisualModel(name, body);
  if (!model || !headerHandle.trim()) throw new Error("recovery_review_invalid");
  const positions = [...new Set(Array.from(body.matchAll(/\{\{(\d+)\}\}/g), m => Number(m[1])))].sort((a,b) => a - b);
  if (positions.some((n, i) => n !== i + 1 || !samples[n]?.trim())) throw new Error("recovery_samples_invalid");
  return {
    name: model.name, language: "pt_BR", category: "MARKETING",
    components: [
      { type: "HEADER", format: "IMAGE", example: { header_handle: [headerHandle] } },
      { type: "BODY", text: model.text, example: { body_text: [["1× Apresentador sem fio", "R$ 199,90", ...positions.map(n => samples[n])]] } },
    ],
  };
}

export interface RecoveryProduct { variantId: string; quantity: number; name: string; unitPriceCents: number }

/** Native checkouts store BRL amounts, storefront snapshots store integer centavos. */
export function recoveryProducts(cart: unknown): RecoveryProduct[] | undefined {
  const source = cart as { currency?: unknown; items?: unknown[] } | null;
  if (!source || (source.currency !== undefined && source.currency !== "BRL")
    || !Array.isArray(source.items) || !source.items.length || source.items.length > 100) return;
  const products: RecoveryProduct[] = [];
  for (const raw of source.items) {
    if (!raw || typeof raw !== "object") return;
    const { variantId, name, quantity, price, unitPriceCents } = raw as Record<string, unknown>;
    const cents = source.currency === "BRL" && typeof price === "number" ? Math.round(price * 100) : unitPriceCents;
    if (typeof variantId !== "string" || !variantId.trim() || typeof name !== "string" || !name.trim()
      || typeof quantity !== "number" || !Number.isSafeInteger(quantity) || quantity <= 0
      || typeof cents !== "number" || !Number.isSafeInteger(cents) || cents < 0 || !Number.isSafeInteger(cents * quantity)
      || (unitPriceCents !== undefined && cents !== unitPriceCents)) return;
    products.push({ variantId, name, quantity, unitPriceCents: cents });
  }
  return products;
}

export function recoveryProductSummary(items: RecoveryProduct[]) {
  const shown = items.slice(0, 3);
  const names = shown.map(({ name, quantity }) => {
    const clean = Array.from(name.replace(/[\p{C}*_~\x60]/gu, " ").replace(/\s+/g, " ").trim());
    return quantity + "× " + (clean.length <= 38 ? clean.join("") : clean.slice(0, 37).join("") + "…");
  });
  const rest = items.slice(shown.length).reduce((sum, item) => sum + item.quantity, 0);
  if (rest) names.push("+" + rest + (rest === 1 ? " item" : " itens"));
  const cents = items.reduce((sum, item) => sum + item.unitPriceCents * item.quantity, 0);
  if (!Number.isSafeInteger(cents)) throw new Error("recovery_invalid_subtotal");
  return { summary: names.join(" · "), subtotal: (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) };
}
