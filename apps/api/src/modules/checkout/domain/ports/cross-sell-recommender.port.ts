import type { Cart, SuggestedProduct } from "@zyon/shared-types";

export const CHECKOUT_CROSS_SELL_RECOMMENDER = Symbol("CHECKOUT_CROSS_SELL_RECOMMENDER");

export interface CheckoutCrossSellRecommenderPort {
  suggest(input: {
    merchant_id: string;
    session_id: string;
    cart: Cart;
    conversionMode?: "preview" | "checkout";
    touchpoint?: "browsing" | "pre_cart" | "post_cart" | "pre_checkout" | "pre_payment" | "post_purchase";
  }): Promise<SuggestedProduct[]>;
}
