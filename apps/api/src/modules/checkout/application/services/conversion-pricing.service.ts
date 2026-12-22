import {previewComplement} from "./preview-complement.js";
import { ConflictException } from "@nestjs/common";
import type { MerchantRules } from "@zyon/shared-types";
import type { CouponRepository } from "../../../coupons/domain/ports/coupon-repository.port.js";
import type { DiscountRulesEnginePort } from "../../../coupons/domain/ports/discount-rules-engine.port.js";
import type { NormalCheckoutCrossSellPort } from "../../../cross-sell/domain/ports/normal-checkout-cross-sell.port.js";
import type { Prisma, PrismaClient } from "@prisma/client";
import { createHash } from "node:crypto";
import type { CashbackRules, ConversionAction, SuggestedProduct } from "@zyon/shared-types";
import { authorizeShippingDiscount } from "@zyon/shipping-engine";
import { earned } from "../../../cashback/domain/cashback.js";
import type { CheckoutCommercialBenefitsService } from "../../../cashback/application/checkout-commercial-benefits.service.js";
import { validateCoupon } from "../../../coupons/domain/policies/coupon-validity.policy.js";
import {
  calculateCouponDiscount,
  calculateShippingDiscount,
} from "../../../coupons/domain/policies/coupon-discount-calculator.js";
import type { NormalCheckoutCrossSellQuote } from "../../../cross-sell/domain/contracts/normal-checkout-cross-sell-command.schemas.js";
import type { StartCheckoutUseCase } from "../use-cases/start-checkout.use-case.js";
import type { ConversionInput, ConversionQuote, ConversionQuotePort } from "./conversion-snapshot.service.js";
import type { ConversionCouponService } from "./conversion-coupon.service.js";

const money = (value: number) => Math.round(value * 100);
const identity = (...values: unknown[]) => createHash("sha256").update(JSON.stringify(values)).digest("hex");

export class ConversionPricingService implements ConversionQuotePort {
  private readonly quotes = new WeakMap<ConversionAction, NormalCheckoutCrossSellQuote>();
  
  constructor(
    private readonly db: PrismaClient,
    private readonly start: StartCheckoutUseCase,
    private readonly commercial: CheckoutCommercialBenefitsService,
    private readonly coupons: ConversionCouponService,
    private readonly sources: {
      coupons: CouponRepository;
      discounts: DiscountRulesEnginePort;
      rules(merchantId:string):Promise<MerchantRules|undefined>;
      lock(tx:Prisma.TransactionClient,scope:{merchantId:string;sessionId:string}):Promise<unknown>;
      crossSell: Pick<NormalCheckoutCrossSellPort,"quote"> & {
        acceptInTransaction(tx:Prisma.TransactionClient,...args:Parameters<NormalCheckoutCrossSellPort["accept"]>):Promise<unknown>;
      }
    }
  ) {}

  async lock(tx: Prisma.TransactionClient, merchantId: string, sessionId: string) {
    await this.commercial.lockInTransaction(tx, merchantId);
    await this.sources.lock(tx, { merchantId, sessionId });
  }

  async accept(tx: Prisma.TransactionClient, input: ConversionInput, action: ConversionAction) {
    if (action.kind === "coupon") {
      await this.coupons.apply(tx, input, action);
      return;
    }
    const quote = this.quotes.get(action);
    if (!quote) throw new ConflictException("conversion_stale");
    await this.sources.crossSell.acceptInTransaction(
      tx,
      { merchantId: input.merchantId, sessionId: input.sessionId },
      {
        suggestion_id: quote.suggestionId,
        accepted_skus: quote.pricing.targets.map((t) => t.sku),
        expected_quote: quote,
      }
    );
  }

  async quote(
    input: ConversionInput,
    productIds: string[],
    suggestions: SuggestedProduct[]
  ): Promise<ConversionQuote> {
    const { merchantId, sessionId, cart, revision, shipping } = input;
    const scope = { merchantId, sessionId };
    const [rules, methods, program, decisions, reviews, prices] = await Promise.all([
      this.sources.rules(merchantId),
      this.start.getPaymentCapabilities(merchantId),
      this.db.cashbackProgram.findUnique({ where: { merchantId } }),
      input.preview
        ? []
        : this.db.checkoutConversionDecision.findMany({ where: scope, select: { offerId: true, result: true } }),
      this.db.productReview.findMany({
        where: {
          merchantId,
          productId: { in: productIds },
          approved: true,
          verified: true,
          orderId: { not: null },
          product: { merchantId, deletedAt: null, isActive: true },
          OR: [{ moderationStatus: null }, { moderationStatus: "approved" }],
        },
        select: {
          merchantId: true,
          productId: true,
          approved: true,
          verified: true,
          orderId: true,
          moderationStatus: true,
          text: true,
          body: true,
        },
        orderBy: { createdAt: "desc" },
        take: 20,
      }),
      this.db.productVariant.findMany({
        where: { product: { merchantId, id: { in: productIds }, deletedAt: null, isActive: true }, isActive: true },
        select: { id: true, price: { select: { costInCents: true } } },
      }),
    ]);
    const costs = new Map(prices.map((p) => [p.id, p.price?.costInCents]));
    const discount = money(cart.currentDiscount ?? 0);
    const total = money(cart.total) - discount;
    const appliedShipping = money(
      (cart.appliedBenefits ?? []).filter((b) => b.kind === "shipping").reduce((sum, b) => sum + b.amount, 0)
    );
    const output: ConversionQuote = {
      candidates: [],
      reviews: reviews.map((r) => ({ ...r, merchantId })),
      payment: [],
      benefits: {
        discountCents:
          discount +
          cart.items.reduce(
            (sum, i) => sum + Math.max(0, money((i.originalPrice ?? i.price) - i.price)) * i.quantity,
            0
          ),
        shippingDiscountCents: shipping ? appliedShipping : 0,
      },
    };
    if (methods.pix && total > 0) output.payment.push({ method: "pix", label: "Pix" });
    if (methods.card && methods.providers?.card === "mercadopago" && total > 0) {
      output.payment.push({
        method: "credit_card",
        label: "Consulte no Mercado Pago se há parcelamento para este pedido.",
      });
    }
    const cashback = program?.published as CashbackRules | null;
    if (program?.status === "active" && cashback && (cashback.allowWithDiscounts || !discount)) {
      output.benefits.cashback = {
        minimumCents: cashback.minimumEarnCents,
        eligibleCents: total,
        projectedCents: earned(total, 0, cashback),
      };
    }
    if (!rules) return output;
    const validShipping =
      shipping?.destinationZip &&
      (!shipping.expiresAt || Date.parse(shipping.expiresAt) > Date.now()) &&
      (!rules.blockedRegions.length || (!!shipping.region && !rules.blockedRegions.includes(shipping.region)));
    if (
      validShipping &&
      shipping &&
      rules.allowFreeShipping &&
      rules.freeShippingMinCartValue > 0 &&
      (shipping.realCost ?? shipping.customerPrice) <= rules.maxShippingSubsidy &&
      (!discount || rules.allowStackDiscountAndFreeShipping)
    ) {
      output.benefits.shipping = {
        minimumCents: money(rules.freeShippingMinCartValue),
        eligibleCents: money(cart.total),
        applied: shipping.customerPrice === 0,
        destinationEligible: true,
      };
    }
    if (input.chargeActive || !cart.items.length) return output;
    const baseCost = cart.items.reduce(
      (sum, i) => sum + (costs.get(i.variantId ?? "") ?? money(i.cost ?? i.price)) * i.quantity,
      0
    );
    const seen = new Set(decisions.map((d) => d.offerId));
    const previouslyChosen = (key: string) =>
      decisions.some((d) => (d.result as { identity?: string }).identity === key);
    const add = (
      action: ConversionAction,
      key: string,
      discountCents: number,
      shippingDiscountCents: number,
      totalCents: number,
      cost: number,
      relevance: number
    ) => {
      if (seen.has(action.offerId) || previouslyChosen(key)) return;
      this.identities.set(action, key);
      const marginCents = totalCents - cost - shippingDiscountCents;
      output.candidates.push({
        action,
        eligible: true,
        available: true,
        declined: false,
        discountCents,
        shippingDiscountCents,
        totalCents,
        marginCents,
        marginAllowed:
          rules.minimumMarginPercent === 0 || marginCents * 100 >= totalCents * rules.minimumMarginPercent,
        relevance,
      });
    };
    if (rules.couponBoxEnabled && !discount && !appliedShipping) {
      const engine = this.sources.discounts;
      for (const entity of await this.sources.coupons.findAllByMerchant(merchantId)) {
        const coupon = entity.snapshot();
        if (
          coupon.strategy_incentive_execution_id ||
          coupon.max_per_buyer !== null ||
          (coupon.max_usages !== null && coupon.usages_count >= coupon.max_usages) ||
          (!shipping?.region && (coupon.allowed_regions.length || coupon.blocked_regions.length)) ||
          !validateCoupon(coupon, cart, shipping?.region).valid
        )
          continue;
        let amount = 0,
          freight = 0;
        if (coupon.discount_type === "percent" || coupon.discount_type === "fixed") {
          const auth = engine.authorizeDiscount(cart, rules, coupon.discount_value, coupon.discount_type);
          if (!auth.approved) continue;
          amount =
            auth.authorizedDiscountCents ??
            money(calculateCouponDiscount({ ...coupon, discount_value: auth.authorizedDiscount }, cart.total));
        } else if (validShipping && shipping) {
          const auth = authorizeShippingDiscount({
            cart,
            shipping,
            rules,
            requestedDiscount: calculateShippingDiscount(coupon, shipping.customerPrice),
            type: coupon.discount_type === "shipping_free" ? "shipping_free" : "shipping_discount_fixed",
          });
          if (!auth.approved) continue;
          freight = money(auth.value);
        }
        if (amount + freight <= 0) continue;
        const key = identity("coupon", coupon.id);
        add(
          {
            kind: "coupon",
            code: coupon.code,
            ...(input.preview && { discountCents: amount }),
            revision,
            offerId: identity(key, amount, freight, coupon.ends_at),
            benefit:
              ((amount + freight) / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) +
              " de desconto" +
              (freight ? " no frete" : ""),
            ...(coupon.ends_at ? { expiresAt: coupon.ends_at } : {}),
          },
          key,
          amount,
          freight,
          total - amount,
          baseCost,
          0
        );
      }
    }
    const previewPromotions=input.preview&&suggestions.length ? await this.db.crossSellPromotion.findMany({where:{merchantId,id:{in:suggestions.flatMap(item=>item.suggestion_id?[item.suggestion_id]:[])}}}):[];
    for (const [index, item] of suggestions.entries()) {
      if (
        !item.product_id ||
        !item.variant_id ||
        !item.suggestion_id ||
        !item.in_stock ||
        cart.items.some((i) => i.sku === item.sku)
      )
        continue;
      const key = identity("complement", item.product_id, item.variant_id);
      if (previouslyChosen(key)) continue;
      let priceCents = money(item.unit_price),
        next = total + priceCents,
        saving = 0;
      let quote: NormalCheckoutCrossSellQuote | undefined;
      let expiresAt: string | undefined;
      if (input.preview) {
        const promotion=previewPromotions.find(p=>p.id===item.suggestion_id);
        if (!promotion) continue;
        expiresAt = promotion.endsAt?.toISOString();
        const pricing=previewComplement(input,item,promotion,rules.maxDiscountPercent);
        const line=pricing?.items.find(i=>i.variantId===item.variant_id);
        if(!pricing||!line)continue;
        priceCents=line.unitPriceCents;
        next=pricing.payableMerchandiseCents;
        saving=pricing.allocatedSavingsCents;
      }else {
        try {
          quote = await this.sources.crossSell.quote(scope, {
            suggestion_id: item.suggestion_id,
            targets: [{ sku: item.sku, variant_id: item.variant_id, quantity: 1 }],
          });
        } catch {
          continue;
        }
        if (String(quote.sessionVersion) !== revision) continue;
        const target = quote.pricing.targets[0];
        if (!target) continue;
        const promotion = await this.db.crossSellPromotion.findFirst({
          where: {
            merchantId, id: target.promotionId, status: "active",
            updatedAt: new Date(target.promotionUpdatedAt),
          },
          select: { endsAt: true },
        });
        if (!promotion) continue;
        expiresAt = promotion.endsAt?.toISOString();
        const line = quote.pricing.items.find((i) => i.variantId === item.variant_id);
        if (!line) continue;
        priceCents = line.unitPriceCents;
        next = quote.pricing.payableMerchandiseCents;
        saving = quote.pricing.allocatedSavingsCents;
      }
      const action: ConversionAction = {
        kind: "complement",
        offerId: identity(key, priceCents, quote?.basisHash),
        ...(expiresAt && { expiresAt }),
        revision,
        priceCents,
        productId: item.product_id,
        variantId: item.variant_id,
        name: item.name,
      };
      if (quote) this.quotes.set(action, quote);
      add(
        action,
        key,
        saving,
        0,
        next,
        baseCost + (costs.get(item.variant_id) ?? priceCents),
        suggestions.length - index
      );
    }
    return output;
  }
  private readonly identities = new WeakMap<ConversionAction, string>();
  identity(action: ConversionAction) {
    return this.identities.get(action);
  }
}
