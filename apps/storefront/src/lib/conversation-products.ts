import type { ConversationBlock, ProductCardBlock, ProductCarouselBlock } from "./types";
import type { StorefrontPublicUiAction } from "@zyon/shared-types";
import { isStorefrontReadUiAction } from "./storefront-read-ui-action";

/** Direct navigation is reserved for explicit product IDs. Never guess from text or a SKU. */
export function detailTarget(action: StorefrontPublicUiAction): string | null {
  if (!isStorefrontReadUiAction(action) || action.tool !== "get_product_details") return null;
  return /^[A-Za-z0-9_-]{1,191}$/.test(action.args.productId) ? action.args.productId : null;
}

/** A list can arrive as individual product cards or a server-paginated carousel. */
export function groupProductCards(blocks: ConversationBlock[]): ConversationBlock[] {
  const cards = blocks.filter((item): item is ProductCardBlock => item.type === "product_card");
  if (cards.length < 2) return blocks;
  const carousel: ProductCarouselBlock = {
    type: "product_carousel",
    data: { products: cards.map(card => card.data) },
  };
  const first = blocks.indexOf(cards[0]);
  return [...blocks.slice(0, first), carousel, ...blocks.slice(first + 1).filter(item => item.type !== "product_card")];
}
