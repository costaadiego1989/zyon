-- Read-only preflight. Include inactive variants because they retain stock history.
-- Return only the affected merchant and variant IDs, never raw product data.
SELECT p.merchant_id, count(*) AS variant_count,
       array_agg(v.id ORDER BY v.id) AS variant_ids
FROM product_variants AS v
JOIN products AS p ON p.id = v.product_id
GROUP BY p.merchant_id, lower(btrim(v.sku, E' \t\n\r'))
HAVING count(*) > 1
ORDER BY p.merchant_id, variant_count DESC, variant_ids;
