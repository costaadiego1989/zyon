export const CATALOG_CACHE = Symbol("CatalogCachePort");

export interface CatalogCachePort {
  invalidateMerchant(merchantId: string): Promise<void>;
}
