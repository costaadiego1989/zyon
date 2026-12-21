export const CATALOG_CACHE = Symbol("CATALOG_CACHE");

export interface CatalogCachePort {
  invalidateMerchant(merchantId: string): Promise<void>;
}
