import { ConflictException } from "@nestjs/common";
import type { Prisma } from "@prisma/client";

/** Run after locking the merchant, before writing any variant or stock row.
 * Retired variants still own their SKU because stock history refers to it. */
export async function assertAvailableSkus(tx: Prisma.TransactionClient, merchantId: string,
  variants: readonly { id?: string; sku: string }[]) {
  const requested = variants.map(({ id, sku }) => ({ id: id ?? null, sku: sku.trim() }));
  const collisions = await tx.$queryRaw<{ sku: string }[]>`
    SELECT DISTINCT r.sku
    FROM jsonb_to_recordset(${JSON.stringify(requested)}::jsonb) AS r(id text, sku text)
    JOIN product_variants v ON lower(btrim(v.sku, E' \t\n\r')) = lower(r.sku)
    JOIN products p ON p.id = v.product_id
    WHERE p.merchant_id = ${merchantId} AND v.id IS DISTINCT FROM r.id`;
  if (collisions.length) throw new ConflictException("sku_already_exists:" + collisions.map(row => row.sku).join(","));
}
