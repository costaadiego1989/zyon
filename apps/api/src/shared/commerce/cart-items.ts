/** Older checkout snapshots recorded a single item by SKU without a quantity. */
export function hasCartItems(items: unknown): boolean {
  return Array.isArray(items) && items.some(item => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return false;
    if (item.quantity === undefined) return typeof item.sku === "string" && !!item.sku.trim();
    return Number.isSafeInteger(item.quantity) && item.quantity > 0;
  });
}
