import type { CommercialNotice, CrossSellDisplayMode } from "@zyon/shared-types";
import type { PublicServiceSchedule } from "../../../catalog/domain/services/service-schedule.js";
import type { ShoppingSearchPlan } from "../contracts/shopping-search-plan.schemas.js";
export interface ProductCardBlock {
  type: "product_card";
  data: {
    ruleNotices?: Array<{ ruleId?: string; message: string }>;
    id: string;
    name: string;
    description?: string;
    price: number;
    priceFormatted: string;
    image?: string;
    images?: string[];
    variants?: Array<{ id: string; name: string; value: string; price?: number; originalPrice?: number; priceFormatted?: string; stock?: number; sku?: string }>;
    inStock: boolean;
    rating?: number;
    reviewCount?: number;
    originalPrice?: number;
    originalPriceFormatted?: string;
    discountPercent?: number;
    stock?: number;
    sku?: string;
    source?: "local" | "marketplace";
    sellerName?: string;
    sellerMerchantId?: string;
    detailed?: boolean;
    productType?: "physical" | "digital" | "service" | "food";
    serviceSchedule?: PublicServiceSchedule;
    optionGroups?: Array<{
      id: string;
      name: string;
      required: boolean;
      selectionType: "single" | "multiple";
      items: Array<{ id: string; name: string; priceModifierInCents: number }>;
    }>;
  };
}

export interface ProductCarouselBlock {
  type: "product_carousel";
  data: {
    products: ProductCardBlock["data"][];
    nextCursor?: string;
    merchantId?: string;
    query?: string;
    categoryId?: string;
    criteria?: ShoppingSearchPlan;
  };
}

export interface ComparisonTableBlock {
  type: "comparison_table";
  data: {
    products: Array<{
      id: string;
      name: string;
      price: number;
      attributes: Record<string, string>;
      stock: number;
      rating?: number;
    }>;
    attributes: string[];
  };
}

export interface CartSummaryBlock {
  type: "cart_summary";
  data: {
    cartId?: string;
    items: Array<{
      variantId: string;
      productName: string;
      variantLabel?: string;
      quantity: number;
      price: number;
      subtotal: number;
      imageUrl?: string;
      selectedOptions?: Array<{ groupName: string; itemName: string; priceModifier: number }>;
      selectedServiceSlotId?: string;
    }>;
    itemCount: number;
    subtotal: number;
    discount?: number;
    couponCode?: string | null;
    freeShipping?: boolean;
    total: number;
    nextNudge?: { kind: string; gap?: number; message: string; reachable: boolean; ruleId?: string };
    activeRules?: Array<{ ruleId?: string; message: string }>;
    commercialNotices?: CommercialNotice[];
  };
}

/** Admission result for the exact buyer add command; it never authorizes payment. */
export interface CartAddResultBlock {
  type: "cart_add_result";
  data: { cartId: string; variantId: string; serviceSlotId?: string; optionItemIds?: string[]; status: "succeeded" | "rejected" | "unknown"; code?: string };
}

export interface ShippingOptionsBlock {
  type: "shipping_options";
  data: {
    options: Array<{
      carrier: string;
      name: string;
      price: number;
      priceFormatted: string;
      days: number;
      estimatedValue?: number;
      estimatedUnit?: "minutes" | "days";
    }>;
  };
}

export interface QuickRepliesBlock {
  type: "quick_replies";
  data: {
    options: string[];
  };
}

export interface CheckoutRedirectBlock {
  type: "checkout_redirect";
  data: {
    url: string;
    sessionId: string;
  };
}

export interface CheckoutPreparedBlock {
  type: "checkout_prepared";
  data: {
    actionId: string;
    cartId: string;
    shippingPreference: "fastest" | "cheapest";
    paymentPreference: "pix" | "card";
  };
}

export interface OrderConfirmationBlock {
  type: "order_confirmation";
  data: {
    orderId: string;
    total: number;
    items: Array<{ productName: string; quantity: number; price: number }>;
    estimatedDelivery?: string;
  };
}

export interface ShippingQuoteInputBlock {
  type: "shipping_quote_input";
  data: { productName: string; productId: string };
}

export interface VariantSelectorBlock {
  type: "variant_selector";
  data: {
    productId: string;
    productName: string;
    groups: Array<{
      name: string;
      options: Array<{ id: string; value: string; available: boolean }>;
    }>;
  };
}

export interface ProductComparisonBlock {
  type: "product_comparison";
  data: {
    products: Array<{
      id: string;
      name: string;
      price: number;
      priceFormatted: string;
      description?: string;
      rating?: number;
      inStock: boolean;
      attributes: Record<string, string>;
    }>;
    missingProductNames?: string[];
  };
}

export interface WishlistBlock {
  type: "wishlist";
  data: {
    items: Array<{
      id: string;
      name: string;
      description?: string;
      price: number;
      priceFormatted: string;
      image?: string;
      images?: string[];
      inStock: boolean;
      rating?: number;
      reviewCount?: number;
    }>;
  };
}

export interface ReviewsBlock {
  type: "reviews";
  data: {
    productId: string;
    productName: string;
    averageRating: number;
    filter?: "positive" | "negative" | "recent";
    totalReviews: number;
    reviews: Array<{
      id: string;
      author: string;
      rating: number;
      text: string;
      date: string;
    }>;
    nextCursor?: string;
  };
}

export interface AddReviewBlock {
  type: "add_review";
  data: { productId: string; productName: string };
}

/** Receipt of a successful submission; pending content is never a public review. */
export interface ReviewSubmissionBlock {
  type: "review_submission";
  data: { reviewId: string; productId: string; status: "pending_moderation" };
}

export interface ProductQuestionsBlock {
  type: "product_questions";
  data: { productId: string; productName: string; scope: "public_answered"; filter: "answered";
    questions: Array<{ id: string; question: string; answer: string }>; totalCount: number };
}

export interface QuestionSubmissionBlock {
  type: "question_submission";
  data: { ticketId: string; productId: string; status: "awaiting_answer"; questionMessageId?: string };
}

export interface BuyerProductQuestionsBlock {
  type: "buyer_product_questions";
  data: { productId: string; productName: string; scope: "buyer_history"; filter: "mine";
    questions: Array<{ id: string; ticketId: string; question: string; date: string; answerState: "not_linked" }>;
    returnedCount: number; hasMore: boolean; historyLimited: true };
}

export interface ProductQuestionInputBlock {
  type: "product_question_input";
  data: { productId: string; productName: string };
}

export interface CrossSellBlock {
  type: "cross_sell";
  data: {
    trigger: string;
    displayMode?: CrossSellDisplayMode;
    products: Array<{
      id: string;
      productId?: string;
      name: string;
      price: number;
      priceFormatted: string;
      image?: string;
      images?: string[];
      inStock: boolean;
      recommendationRuleId?: string;
      promoId?: string;
    }>;
  };
}

export interface CouponListBlock {
  type: "coupon_list";
  data: {
    coupons: Array<{
      code: string;
      description: string;
      minCartValue?: number;
      minCartValueFormatted?: string;
      expiresAt: string | null;
    }>;
    progressive?: { maxPercent: number; description: string };
    advancedRules?: Array<{ label: string }>;
  };
}

export interface CategoryCarouselBlock {
  type: "category_carousel";
  data: { categories: Array<{ id: string; name: string; slug?: string; productCount: number }> };
}

import type { ServiceBookingResult } from "../contracts/service-booking-tool.schemas.js";

export type ConversationBlock =
  | { type: "service_booking"; data: ServiceBookingResult }
  | { type: "cart_add_result"; data: { cartId: string; variantId: string; serviceSlotId?: string; optionItemIds?: string[]; status: "succeeded" | "rejected" | "unknown"; code?: string } }
  | FiscalInvoicesBlock
  | ProductCardBlock
  | ProductCarouselBlock
  | ComparisonTableBlock
  | CartSummaryBlock
  | ShippingOptionsBlock
  | QuickRepliesBlock
  | CheckoutRedirectBlock
  | CheckoutPreparedBlock
  | OrderConfirmationBlock
  | ShippingQuoteInputBlock
  | VariantSelectorBlock
  | ProductComparisonBlock
  | WishlistBlock
  | ReviewsBlock
  | AddReviewBlock
  | ReviewSubmissionBlock
  | ProductQuestionsBlock
  | QuestionSubmissionBlock
  | BuyerProductQuestionsBlock
  | ProductQuestionInputBlock
  | CrossSellBlock
  | CouponListBlock
  | CategoryCarouselBlock;

export interface FiscalInvoicesBlock {
  type: "fiscal_invoices";
  data: { orderId: string; invoices: Array<{ intentId: string; sellerMerchantId: string; environment: "production" | "homologation"; state: string; documentState: string; number?: string; options: Array<{ label: string; action: "navigate"; href: string }> }> };
}
