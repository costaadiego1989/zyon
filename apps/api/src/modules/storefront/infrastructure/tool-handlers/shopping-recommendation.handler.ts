import type { ToolRequestContext } from "../../domain/tools/tool-context.js";
import type { StoreToolHandlers } from "../../domain/tools/types.js";
import { storefrontToolOutputSchemas } from "../../domain/contracts/storefront-tool-output.schemas.js";
import { catalogOffers, type CatalogDeps } from "../../application/services/shopping-recommendation.service.js";

export { catalogOffers, createShoppingRecommendationReader } from "../../application/services/shopping-recommendation.service.js";

export function withCatalogOffers(deps: CatalogDeps, ctx: ToolRequestContext,
  search: StoreToolHandlers["searchProducts"]): StoreToolHandlers["searchProducts"] {
  return async args => {
    const result = await search(args);
    if (args.lookupOnly) return result;
    const parsed = storefrontToolOutputSchemas.search_products.safeParse(result);
    if (!parsed.success) return result;
    const page = parsed.data;
    const offers = await catalogOffers(deps, ctx, page.products);
    if (!offers.size) return result;
    return { ...page, products: page.products.map(product => {
      const quote = offers.get(product.id);
      if (!quote || product.source === "marketplace") return product;
      const ids = new Set(quote.variants?.map(v => v.id));
      return { ...product, price: quote.price, originalPrice: quote.originalPrice, discountPercent: quote.discountPercent,
        variants: [...(quote.variants ?? []), ...(product.variants ?? []).filter(v => !ids.has(v.id))] };
    }) };
  };
}
