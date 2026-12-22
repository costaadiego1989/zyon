import type { Cart, ConversionChannel, PaymentMethod, SuggestedProduct, ShippingQuote } from "@zyon/shared-types";
import type { CheckoutCrossSellRecommenderPort } from "../../domain/ports/cross-sell-recommender.port.js";
import { projectBenefits, type ConversionBenefits } from "../../domain/services/conversion-benefits.js";
import type { ConversionCandidate } from "../../domain/services/conversion-ranking.js";

export interface ConversionInput {
  merchantId: string;
  sessionId: string;
  channel: ConversionChannel;
  revision: string;
  cart: Cart;
  shipping?: ShippingQuote;
  paymentMethod?: PaymentMethod;
  /** Presentation only. Never changes the stored method, pricing or charge. */
  paymentSelection?: PaymentMethod | "debit_card";
  chargeActive?: boolean;
  preview?: boolean;
}

export interface ConversionReview {
  merchantId: string;
  productId: string;
  approved: boolean;
  verified: boolean;
  moderationStatus: string | null;
  orderId: string | null;
  body: string | null;
  text: string | null;
}

export interface ConversionQuote {
  benefits: ConversionBenefits;
  candidates: ConversionCandidate[];
  reviews: ConversionReview[];
  payment: { method: PaymentMethod; label: string }[];
}

/** Read-only pricing adapter. Inputs are server-resolved, never a submitted quote. */
export interface ConversionQuotePort {
  quote(input: ConversionInput, productIds: string[], suggestions: SuggestedProduct[]): Promise<ConversionQuote>;
}

export class ConversionSnapshotService {
  constructor(private readonly port: ConversionQuotePort, private readonly recommender: CheckoutCrossSellRecommenderPort) {}

  async read(input: ConversionInput, suggest: boolean) {
    const suggestions = suggest && !input.chargeActive ? await this.recommender.suggest({
      merchant_id: input.merchantId, session_id: input.sessionId, cart: input.cart, touchpoint: "pre_payment",
      conversionMode: input.preview ? "preview" : "checkout",
    }) : [];
    const ids = new Set([...input.cart.items, ...suggestions].flatMap(p => p.product_id ? [p.product_id] : []));
    const quote = await this.port.quote(input, [...ids], suggestions);
    const selected = input.paymentSelection ?? input.paymentMethod;
    const payment = quote.payment.filter(term =>
      (term.method === "pix" || term.method === "credit_card") &&
      (!selected || term.method === selected)
    ).map(term => term.label);
    return { ...projectBenefits(quote.benefits), payment, candidates: quote.candidates, reviews: quote.reviews };
  }
}