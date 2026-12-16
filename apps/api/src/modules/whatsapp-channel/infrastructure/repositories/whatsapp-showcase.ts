import type { PrismaClient } from "@prisma/client";
import type { WelcomeProduct } from "../../domain/ui/meta-ui.types.js";

// Only a read hint. Option selection, price and admission belong to storefront.
export async function requestedProduct(db: PrismaClient, merchantId: string, message: string) {
  const match = /^(?:adicionar?|colocar?|inserir|inclu[ia]r?)\s+(?:(?:o|a|um|uma|1)\s+)?([\p{L}\d][\p{L}\d .-]{2,99}?)\s+(?:ao|no|na|à)\s+(?:meu\s+)?(?:carrinho|sacola)[!.]*$/iu.exec(message.trim());
  if (!match || /^\d+\b/.test(match[1])) return;
  const hits = await db.product.findMany({
    where: { merchantId, isActive: true, deletedAt: null, type: "physical",
      name: { contains: match[1], mode: "insensitive" } },
    take: 2, select: { id: true, variants: { where: { isActive: true }, take: 2, select: { id: true } } },
  });
  if (hits.length === 1 && hits[0].variants.length === 1)
    return { productId: hits[0].id, variantId: hits[0].variants[0].id };
}

// Rank units across variants, with a deterministic tie break for unsold items.
// The welcome list opens live details, so it never quotes a stale base price.
export function welcomeProducts(db: PrismaClient, merchantId: string) {
  return db.$queryRaw<WelcomeProduct[]>`
    WITH sales AS (
      SELECT item->>'variantId' AS variant, SUM((item->>'quantity')::numeric) AS units
      FROM completed_orders o
      CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(o.line_items_json) = 'array'
        THEN o.line_items_json ELSE '[]'::jsonb END) item
      WHERE o.merchant_id = ${merchantId} AND o.status = 'approved' AND o.cancelled_at IS NULL
        AND item->>'quantity' ~ '^[1-9][0-9]*$'
      GROUP BY 1
    )
    SELECT p.id, p.name
    FROM products p
    JOIN product_variants v ON v.product_id = p.id
    LEFT JOIN sales ON sales.variant = v.id
    WHERE p.merchant_id = ${merchantId} AND p.is_active AND p.deleted_at IS NULL AND p.type = 'physical'
      AND EXISTS (
        SELECT 1 FROM product_variants av JOIN product_prices pp ON pp.variant_id = av.id
        JOIN product_stock st ON st.variant_id = av.id
        WHERE av.product_id = p.id AND av.is_active AND pp.base_price_in_cents > 0 AND st.quantity > st.reserved
      )
    GROUP BY p.id
    ORDER BY SUM(sales.units) DESC NULLS LAST,
      (COALESCE(p.metadata->>'featured', 'false') = 'true' OR EXISTS (
        SELECT 1 FROM collection_products cp JOIN product_collections c ON c.id = cp.collection_id
        WHERE cp.product_id = p.id AND c.merchant_id = ${merchantId} AND LOWER(c.name) IN ('destaque','destaques')
      )) DESC, p.created_at DESC, p.id
    LIMIT 10
  `;
}
