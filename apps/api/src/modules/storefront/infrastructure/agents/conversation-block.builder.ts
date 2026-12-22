import type { ConversationBlock } from "../../domain/types/conversation-block.js";
import { STOREFRONT_TOOL_OUTCOME_UNKNOWN } from "../../domain/errors/store-tool-outcome-unknown.error.js";
import { STOREFRONT_CONTRACT_FALLBACK } from "../../domain/contracts/storefront-conversation.schemas.js";
import { commercialNoticesSchema } from "../../domain/contracts/commercial-notice.schemas.js";
import { storefrontShippingReferenceResultSchema } from "../../domain/contracts/storefront-shipping-reference.schemas.js";
import { storefrontToolOutputSchemas } from "../../domain/contracts/storefront-tool-output.schemas.js";
import { currentDealCardPricing } from "./current-deal-card-pricing.js";
import { publicProductSummary } from "../../domain/services/public-product-summary.js";
import { catalogResultCopy } from "../../domain/services/catalog-result-copy.js";

export interface BuildBlocksInput {
  searchPurpose?: "discovery" | "lookup";
  presentationMode?: "legacy" | "structured";
  toolResults: Record<string, unknown>;
  userMessage: string;
  finalContent: string;
  merchantId: string;
}

export interface BuildBlocksResult {
  blocks: ConversationBlock[];
  finalContent: string;
  canonicalReadMessage?: true;
}

/** A rating is only meaningful when it comes with actual product reviews. */
function productRating(product: { rating?: unknown; reviewCount?: unknown }): number | undefined {
  return typeof product.reviewCount === "number" && product.reviewCount > 0
    && typeof product.rating === "number" && Number.isFinite(product.rating) && product.rating >= 1 && product.rating <= 5
    ? product.rating : undefined;
}

function presentedVariant(variant: any, productType?: string) {
  const labels: Record<string, string> = { color: "Cor", size: "Tamanho", material: "Material", weight: "Peso", length: "Comprimento", width: "Largura", height: "Altura", style: "Estilo", flavor: "Sabor", voltage: "Voltagem", capacity: "Capacidade", model: "Modelo", edition: "Edição", pack: "Pacote", type: "Tipo", format: "Formato" };
  const attribute = Object.keys(variant.attributes ?? {})[0] ?? "SKU";
  const tracksQuantity = productType !== "digital" && productType !== "service";
  const stock = tracksQuantity && typeof variant.stockQuantity === "number"
    ? Math.max(0, variant.stockQuantity - (variant.stockReserved ?? 0)) : undefined;
  const price = variant.price ?? variant.basePriceInCents;
  return { id: variant.id ?? variant.sku, name: labels[attribute.toLowerCase()] ?? attribute,
    value: Object.values(variant.attributes ?? {})[0] as string ?? variant.sku ?? variant.id,
    sku: variant.sku, stock, price,
    ...(variant.originalPrice > price && variant.originalPrice === variant.basePriceInCents ? { originalPrice: variant.originalPrice } : {}),
    priceFormatted: typeof price === "number" ? new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(price / 100) : undefined };
}

export function buildConversationBlocks(input: BuildBlocksInput): BuildBlocksResult {
  const blocks: ConversationBlock[] = [];
  let finalContent = input.finalContent;
  const toolResults = input.toolResults;
  const invoice = toolResults["get_invoice"] as { orderId?: string; invoices?: Array<{ intentId: string; sellerMerchantId: string; environment: "production" | "homologation"; state: string; documentState: string; number?: string; options?: Array<{ label: string; action: string; href: string }> }> } | undefined;
  if (invoice?.orderId && Array.isArray(invoice.invoices)) blocks.push({ type: "fiscal_invoices", data: { orderId: invoice.orderId, invoices: invoice.invoices.map(row => ({ intentId: row.intentId, sellerMerchantId: row.sellerMerchantId, environment: row.environment, state: row.state, documentState: row.documentState, ...(row.number ? { number: row.number } : {}), options: (row.options ?? []).filter(o => o.action === "navigate" && /^\/store\/[^?]+\?/.test(o.href)).map(o => ({ label: o.label, action: "navigate", href: o.href })) })) } });
  const addItemResult = toolResults["add_item_to_cart"] as any;
  const userMessage = input.userMessage;

  if ((toolResults.apply_coupon as { error?: unknown } | undefined)?.error === STOREFRONT_TOOL_OUTCOME_UNKNOWN)
    return { blocks: [], finalContent: STOREFRONT_CONTRACT_FALLBACK };

  if (typeof addItemResult?.error === "string" && /^service_(?:slot|schedule)_/.test(addItemResult.error)) {
    return { blocks: [], finalContent: "Não foi possível adicionar esse horário. Revise a data e o horário oferecidos antes de tentar novamente." };
  }
  if (typeof addItemResult?.error === "string" && (/^food_option_/.test(addItemResult.error)
    || ["required_group_missing", "unknown_option_item", "single_group_multiple_selected"].includes(addItemResult.error))) {
    return { blocks: [], finalContent: "Não foi possível adicionar essa combinação. Revise as opções do produto e os limites de seleção." };
  }
  if (addItemResult?.error === "variant_out_of_stock" || addItemResult?.error === "marketplace_insufficient_stock") {
    return { blocks: [], finalContent: "A quantidade escolhida não está disponível em estoque. Escolha outra quantidade ou produto." };
  }
  if (addItemResult?.error === "stock_validation_unavailable") {
    return { blocks: [], finalContent: "Não foi possível consultar o estoque agora. Tente novamente em alguns instantes." };
  }
  if (addItemResult?.error === "digital_content_unavailable" || addItemResult?.error === "product_unavailable") {
    return { blocks: [], finalContent: "Este produto está indisponível no momento. Escolha outro produto." };
  }

  const skipProductCarousel = input.searchPurpose === "lookup" || !!toolResults["add_item_to_cart"] || !!toolResults["get_product_details"];
  const isDetailIntent = input.presentationMode === "structured" ? false
    : /detalh|saber mais|informa[cç]|especifica|mais sobre|me fale|conte.*sobre/i.test(userMessage);
  const searchData = toolResults["search_products"] as any;
  const singleSearchAsDetail = input.searchPurpose !== "lookup" && !toolResults["get_product_details"] && isDetailIntent && searchData?.products?.length === 1;

  if (singleSearchAsDetail) {
    const p = searchData.products[0];
    const formatPrice = (cents: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
    const price = p.price ?? 0;
    blocks.push({
      type: "product_card",
      data: {
        id: p.id,
        name: p.name,
        description: p.description ?? undefined,
        ruleNotices: p.ruleNotices,
        price,
        priceFormatted: formatPrice(price),
        ...(p.originalPrice > price && !p.coupon
          ? { originalPrice: p.originalPrice, originalPriceFormatted: formatPrice(p.originalPrice), discountPercent: p.discountPercent } : {}),
        image: p.image,
        images: p.images ?? (p.image ? [p.image] : []),
        inStock: p.inStock ?? true,
        rating: productRating(p),
        reviewCount: p.reviewCount ?? 0,
        detailed: true,
        stock: p.inStock ? undefined : 0,
        sku: p.variants?.[0]?.sku ?? p.variants?.[0]?.id,
        variants: p.variants?.map((v: any) => presentedVariant(v, p.type ?? p.productType)),
        optionGroups: Array.isArray(p.optionGroups) && p.optionGroups.length > 0 ? p.optionGroups : undefined,
        productType: p.type ?? p.productType, serviceSchedule: p.serviceSchedule,
      }
    } as any);
    if ((p.type ?? p.productType) === "digital" && typeof p.inStock === "boolean") {
      finalContent = p.inStock ? `${p.name} está disponível. O acesso digital será liberado após a confirmação do pagamento.`
        : `${p.name} está indisponível no momento. Posso ajudar a encontrar outro produto?`;
    } else if (!finalContent || finalContent.trim().length === 0) {
      finalContent = "Aqui estão os detalhes completos:";
    }
  } else if (toolResults["search_products"] && !skipProductCarousel) {
    const searchData = toolResults["search_products"] as any;
    if (searchData?.products?.length > 0) {
      finalContent = catalogResultCopy(finalContent, searchData.products.length);
      if (!finalContent.trim()) {
        finalContent = "Encontrei estas opções no catálogo. Confira os detalhes para escolher a que faz sentido para você.";
      }
      const formatPrice = (cents: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
      const isMarketplaceSource = searchData.source === "marketplace" || searchData.source === "mixed";
      blocks.push({
        type: "product_carousel",
        data: {
          products: searchData.products.map((p: any) => ({
            id: p.id,
            name: p.name,
            description: p.description ?? undefined,
            ruleNotices: p.ruleNotices,
            price: p.price,
            priceFormatted: formatPrice(p.price),
            ...(typeof p.originalPrice === "number" && p.originalPrice > p.price && !p.coupon
              ? { originalPrice: p.originalPrice, originalPriceFormatted: formatPrice(p.originalPrice), discountPercent: p.discountPercent } : {}),
            image: p.image,
            images: p.images ?? (p.image ? [p.image] : []),
            inStock: p.inStock ?? true,
            rating: productRating(p),
            reviewCount: p.reviewCount,
            variants: p.variants?.map((v: any) => presentedVariant(v, p.type ?? p.productType)),
            optionGroups: Array.isArray(p.optionGroups) && p.optionGroups.length > 0 ? p.optionGroups : undefined,
            productType: p.type ?? p.productType,
            serviceSchedule: p.serviceSchedule,
            source: p.source ?? (isMarketplaceSource ? "marketplace" : "local"),
            sellerName: p.sellerName ?? undefined,
            sellerMerchantId: p.sellerMerchantId,
          })),
          ...(searchData.nextCursor == null ? {} : { nextCursor: searchData.nextCursor }),
          merchantId: input.merchantId,
          query: searchData.query,
          categoryId: searchData.categoryId,
          criteria: searchData.searchEvidence?.appliedPlan,
        }
      });
    }
  }
  const skipProductCard = !!toolResults["get_similar_products"] || !!toolResults["compare_products"];
  if (toolResults["get_product_details"] && !skipProductCard) {
    const detailData = toolResults["get_product_details"] as any;
    if (detailData?.product) {
      const p = detailData.product;
      const formatPrice = (cents: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
      const { variants, firstDeal } = currentDealCardPricing(p, toolResults["get_daily_deals"]);
      const price = variants[0]?.price ?? p.price ?? variants[0]?.basePriceInCents ?? 0;
      const original = firstDeal?.originalPrice ?? (variants[0]?.originalPrice === variants[0]?.basePriceInCents ? variants[0]?.originalPrice : undefined);
      const isDigitalOrService = p.type === "digital" || p.type === "service";
      blocks.push({
        type: "product_card",
        data: {
          id: p.id,
          name: p.name,
          description: p.description ?? undefined,
          ruleNotices: p.ruleNotices,
          price,
          priceFormatted: formatPrice(price),
          ...(original != null && original > price && p.source !== "marketplace" ? {
            originalPrice: original, originalPriceFormatted: formatPrice(original),
            discountPercent: firstDeal?.discountPercent ?? Math.floor((original - price) * 100 / original),
          } : {}),
          image: Array.isArray(p.images) ? p.images[0] : p.image ?? p.media?.find((media: { type?: string }) => media.type === "IMAGE")?.url,
          images: p.images ?? p.media?.filter((media: { type?: string }) => media.type === "IMAGE").map((media: { url: string }) => media.url) ?? (p.image ? [p.image] : []),
          inStock: typeof p.inStock === "boolean" ? p.inStock : p.type === "service" || (!isDigitalOrService && (p.stock ?? 0) > 0),
          rating: productRating(p),
          reviewCount: p.reviewCount ?? 0,
          detailed: true,
          stock: isDigitalOrService ? undefined : (p.stock ?? 0),
          productType: p.type,
          serviceSchedule: p.serviceSchedule,
          sku: variants[0]?.sku, source: p.source, sellerName: p.sellerName, sellerMerchantId: p.sellerMerchantId,
          variants: variants.map((v: any) => presentedVariant(v, p.type)),
          optionGroups: Array.isArray(p.optionGroups) && p.optionGroups.length > 0 ? p.optionGroups : undefined,
        }
      });

      if (!addItemResult && p.type === "digital" && typeof p.inStock === "boolean") {
        // Physical quantity zero is not evidence of digital unavailability.
        finalContent = p.inStock
          ? `${p.name} está disponível. O acesso digital será liberado após a confirmação do pagamento.`
          : `${p.name} está indisponível no momento. Posso ajudar a encontrar outro produto?`;
      } else if (!finalContent || finalContent.trim().length === 0) {
        finalContent = "Aqui estão os detalhes completos:";
      }
    } else {
      finalContent = detailData?.error === "product_not_found"
        ? "Desculpe, não encontrei esse produto no catálogo. Posso ajudar com outra coisa?"
        : "Não consegui carregar os detalhes do produto. Tente novamente ou escolha outro produto.";
    }
  }
  const skipCartBlock = !!toolResults["quote_shipping"];
 
  const couponResult = (toolResults["apply_coupon"] ?? toolResults["remove_coupon"]) as any;
  const couponNotices = commercialNoticesSchema.parse(couponResult?.commercialNotices ?? []);
  if (couponResult?.applied === false && couponNotices.length > 0) finalContent = couponNotices.map(notice => notice.message).join(" ");
  if (couponResult?.applied && couponResult?.items?.length > 0 && !skipCartBlock) {
    blocks.push({
      type: "cart_summary",
      data: {
        cartId: couponResult.cartId,
        items: couponResult.items.map((i: any) => ({
          variantId: i.variantId,
          optionItemIds: i.optionItemIds,
          selectionLabel: i.selectionLabel,
          serviceSlotId: i.serviceSlotId === null ? null : i.serviceSlotId ?? i.selectedServiceSlot?.slotId,
          productName: i.name,
          quantity: i.quantity,
          price: i.unitPrice,
          subtotal: i.lineTotal ?? i.unitPrice * i.quantity,
          imageUrl: i.imageUrl, selectedOptions: i.selectedOptions, selectedServiceSlotId: i.selectedServiceSlot?.slotId,
        })),
        itemCount: couponResult.itemCount,
        subtotal: couponResult.total,
        discount: couponResult.discount ?? 0,
        couponCode: couponResult.couponCode ?? null,
        freeShipping: false,
        total: (couponResult.total ?? 0) - (couponResult.discount ?? 0),
        commercialNotices: couponNotices.length ? couponNotices : undefined,
      }
    });
  }

  if (addItemResult?.error === "variant_selection_required" && addItemResult.variantSelection?.variants?.length > 0) {
    const selection = addItemResult.variantSelection;
    blocks.push({
      type: "variant_selector",
      data: {
        productId: selection.productId,
        productName: selection.productName,
        groups: [{
          name: "Variação",
          options: selection.variants.map((variant: { id: string; label: string }) => ({
            id: variant.id,
            value: variant.label,
            available: true,
          })),
        }],
      },
    });
    finalContent = "Qual variação você prefere?";
  }

  const latestCart = toolResults["clear_cart"] ?? toolResults["update_cart_item"] ?? toolResults["remove_cart_item"] ?? toolResults["add_item_to_cart"] ?? toolResults["get_cart"];
  const added = addItemResult?.addedItem;
  if (!addItemResult?.error && typeof addItemResult?.cartId === "string" && typeof added?.variantId === "string"
    && Array.isArray(addItemResult.items) && addItemResult.items.some((item: any) => item.variantId === added.variantId
      && item.quantity > 0 && (item.selectedServiceSlot?.slotId ?? undefined) === (added.serviceSlotId ?? undefined))) {
    blocks.push({ type: "cart_add_result", data: { cartId: addItemResult.cartId, variantId: added.variantId,
      serviceSlotId: added.serviceSlotId, optionItemIds: added.optionItemIds ?? [], status: "succeeded" } });
  }
  if (latestCart) {
    const cartData = latestCart as any;
    const notices = [...new Map([...couponNotices, ...commercialNoticesSchema.parse(cartData?.commercialNotices ?? [])]
      .map(notice => [notice.code, notice] as const)).values()];
    if (Array.isArray(cartData?.items) && !couponResult?.applied) {
      blocks.push({
        type: "cart_summary",
        data: {
          cartId: cartData.cartId,
          items: cartData.items.map((i: any) => ({
            variantId: i.variantId,
            optionItemIds: i.optionItemIds,
            selectionLabel: i.selectionLabel,
            serviceSlotId: i.serviceSlotId === null ? null : i.serviceSlotId ?? i.selectedServiceSlot?.slotId,
            productName: i.name,
            variantLabel: i.variantLabel,
            quantity: i.quantity,
            price: i.unitPrice,
            subtotal: i.lineTotal ?? i.unitPrice * i.quantity,
            imageUrl: i.imageUrl, selectedOptions: i.selectedOptions, selectedServiceSlotId: i.selectedServiceSlot?.slotId,
          })),
          itemCount: cartData.itemCount,
          subtotal: cartData.total,
          discount: cartData.discount ?? 0,
          freeShipping: cartData.freeShipping ?? false,
          total: cartData.total - (cartData.discount ?? 0),
          nextNudge: cartData.nextNudge ?? undefined,
          activeRules: cartData.activeRules ?? undefined,
          commercialNotices: notices.length ? notices : undefined,
        }
      });
    }
  }
  const suggestionData = (toolResults["add_item_to_cart"] ?? toolResults["get_product_details"]) as any;
  if (suggestionData) {
    const cartData = suggestionData;
    if (cartData?.crossSellSuggestions?.length > 0) {
      const formatPrice = (v: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(v);
      blocks.push({
        type: "cross_sell",
        data: {
          trigger: "Produtos que podem complementar seu pedido",
          displayMode: cartData.crossSellDisplayMode ?? "interstitial",
          products: cartData.crossSellSuggestions.map((p: any) => ({
            id: p.sku,
            productId: p.productId,
            name: p.name,
            price: p.price,
            priceFormatted: formatPrice(p.price),
            image: p.imageUrl,
            inStock: true,
            discountPercent: p.discountPercent,
            promoId: p.promoId,
            recommendationRuleId: p.recommendationRuleId,
            couponCode: p.couponCode,
          })),
        }
      } as any);
    }
  }
  if (toolResults["quote_shipping"]) {
    const shipping = storefrontShippingReferenceResultSchema.safeParse(toolResults["quote_shipping"]);
    if (shipping.success && shipping.data.options.length > 0) {
      const shippingData = shipping.data;
      // The carrier/reference response owns these values. A malformed model
      // narration cannot turn a successful read into an apparent quote failure.
      finalContent = "Estas são as opções de entrega disponíveis para o CEP informado.";
      const formatPrice = (cents: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
      blocks.push({
        type: "shipping_options",
        data: {
          options: shippingData.options.map(o => ({
            carrier: o.carrier,
            name: o.name,
            price: o.price,
            priceFormatted: formatPrice(o.price),
            days: o.days, estimatedValue: o.estimatedValue, estimatedUnit: o.estimatedUnit,
          }))
        }
      });
    }
  }
  if (toolResults["compare_products"]) {
    const compareData = toolResults["compare_products"] as any;
    if (compareData?.comparison?.length >= 2) {
      const formatPrice = (cents: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
      blocks.push({
        type: "product_comparison",
        data: {
          products: compareData.comparison.map((p: any) => ({
            id: p.id,
            name: p.name,
            description: publicProductSummary(p.description),
            price: p.price,
            priceFormatted: formatPrice(p.price),
            rating: typeof p.rating === "number" ? p.rating : undefined,
            inStock: p.type === "digital" || p.type === "service" || (p.stock ?? 0) > 0,
            attributes: p.attributes ?? {},
          })),
          missingProductNames: Array.isArray(compareData.missingProductNames) ? compareData.missingProductNames : undefined,
        }
      });
    } else if ((!finalContent || finalContent === STOREFRONT_CONTRACT_FALLBACK) && compareData?.requiresProductNames) {
      finalContent = compareData.missingProductNames?.length
        ? `Não localizei uma correspondência exata para: ${compareData.missingProductNames.join(", ")}. Confira os nomes no catálogo e me diga quais produtos deseja comparar.`
        : "Para comparar, informe os nomes de pelo menos dois produtos.";
    }
  }

  const wishlistData = (toolResults["remove_from_wishlist"] ?? toolResults["add_to_wishlist"] ?? toolResults["get_wishlist"]) as any;
  if (wishlistData && Array.isArray(wishlistData.items) && wishlistData.items.length > 0) {
    blocks.push({
      type: "wishlist",
      data: { items: wishlistData.items },
    });
  }
  const skipCategoryCarousel = !!toolResults["search_products"];
  if (toolResults["list_categories"] && !skipCategoryCarousel) {
    const catData = toolResults["list_categories"] as any;
    if (catData?.categories?.length > 0) {
      blocks.push({
        type: "category_carousel",
        data: {
          categories: catData.categories.map((c: any) => ({
            id: c.id,
            name: c.name,
            slug: c.slug,
            productCount: c.productCount ?? 0,
          }))
        }
      } as any);
    }
  }
  const questions = storefrontToolOutputSchemas.get_product_questions.safeParse(toolResults.get_product_questions);
  if (questions.success) {
    if (questions.data.scope === "public_answered") {
      blocks.push({ type: "product_questions", data: questions.data });
      finalContent = questions.data.totalCount ? `Confira as perguntas públicas respondidas sobre ${questions.data.productName}.`
        : `Ainda não há perguntas públicas respondidas sobre ${questions.data.productName}. Você pode enviar uma pergunta à loja.`;
    } else {
      blocks.push({ type: "buyer_product_questions", data: questions.data });
      finalContent = "Este histórico inclui somente perguntas recentes registradas com vínculo à sua conta. Não inclui registros antigos sem esse vínculo. As respostas ainda não são vinculadas individualmente; acompanhe o atendimento pelo protocolo.";
    }
  }
  const submittedQuestion = storefrontToolOutputSchemas.create_question.safeParse(toolResults.create_question);
  if (submittedQuestion.success) {
    blocks.push({ type: "question_submission", data: { ticketId: submittedQuestion.data.id,
      productId: submittedQuestion.data.productId, status: submittedQuestion.data.status,
      ...(submittedQuestion.data.questionMessageId ? { questionMessageId: submittedQuestion.data.questionMessageId } : {}) } });
    finalContent = "Sua pergunta foi encaminhada ao atendimento da loja. Acompanhe a resposta pelo protocolo informado.";
  }
  const submittedReview = storefrontToolOutputSchemas.create_review.safeParse(toolResults.create_review);
  if (submittedReview.success) {
    blocks.push({ type: "review_submission", data: { reviewId: submittedReview.data.id,
      productId: submittedReview.data.productId, status: submittedReview.data.status } });
  }

  if (toolResults["get_reviews"]) {
    const reviewsData = toolResults["get_reviews"] as any;
    if (Array.isArray(reviewsData?.reviews) && (reviewsData.reviews.length > 0 || reviewsData.productId && reviewsData.productName)) {
      blocks.push({
        type: "reviews",
        data: {
          productId: reviewsData.productId ?? "",
          productName: reviewsData.productName ?? "",
          nextCursor: reviewsData.nextCursor,
          filter: reviewsData.filter,
          averageRating: reviewsData.averageRating ?? 0,
          totalReviews: reviewsData.totalCount ?? reviewsData.reviews.length,
          reviews: reviewsData.reviews.map((r: any) => ({
            id: r.id,
            author: r.author,
            rating: r.rating,
            text: r.text,
            date: r.date,
          })),
        }
      } as any);
    }
  }
  if (toolResults["get_similar_products"]) {
    const similarData = toolResults["get_similar_products"] as any;
    if (similarData?.products?.length > 0) {
      const formatPrice = (cents: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
      blocks.push({
        type: "cross_sell",
        data: {
          trigger: "similar",
          products: similarData.products.map((p: any) => ({
            id: p.id,
            name: p.name,
            price: p.price,
            priceFormatted: formatPrice(p.price),
            image: p.image,
            images: p.images ?? (p.image ? [p.image] : []),
            inStock: p.inStock ?? true,
          }))
        }
      } as any);
    }
  }
  if (toolResults["get_daily_deals"]) {
    const dealsData = toolResults["get_daily_deals"] as any;
    if (dealsData?.deals?.length > 0) {
      const formatPrice = (cents: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
      blocks.push({
        type: "product_carousel",
        data: {
          products: dealsData.deals.map((p: any) => ({
            id: p.id,
            name: p.name,
            price: p.price,
            priceFormatted: formatPrice(p.price),
            originalPrice: p.originalPrice,
            originalPriceFormatted: p.originalPrice ? formatPrice(p.originalPrice) : undefined,
            discountPercent: p.discountPercent,
            image: p.image,
            images: p.images ?? (p.image ? [p.image] : []),
            inStock: p.inStock ?? true,
          })),
          merchantId: input.merchantId,
        }
      });
    }
  }
  if (toolResults["create_checkout_session"]) {
    const checkoutData = toolResults["create_checkout_session"] as any;
    if (checkoutData?.budgetRequired) {
      blocks.push({ type: "quick_replies", data: { options: ["Solicitar orçamento"] } } as any);
    } else if (checkoutData?.checkoutPrepared) {
      blocks.push({
        type: "checkout_prepared",
        data: {
          actionId: checkoutData.actionId,
          cartId: checkoutData.cartId,
          shippingPreference: checkoutData.shippingPreference,
          paymentPreference: checkoutData.paymentPreference,
        },
      } as any);
    } else if (checkoutData?.checkoutUrl) {
      blocks.push({
        type: "checkout_redirect",
        data: {
          url: checkoutData.checkoutUrl,
          sessionId: checkoutData.sessionId ?? "",
        }
      } as any);
    }
  }

  // Coupons + progressive + advanced rules → coupon_list card block.
  if (toolResults["list_promotions"]) {
    const promoData = toolResults["list_promotions"] as any;
    const coupons = Array.isArray(promoData?.coupons) ? promoData.coupons : (Array.isArray(promoData?.promotions) ? promoData.promotions : []);
    const progressive = promoData?.progressive;
    const advancedRules = Array.isArray(promoData?.advancedRules) ? promoData.advancedRules : [];
    if (coupons.length > 0 || progressive || advancedRules.length > 0) {
      const fmt = (v: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(v);
      blocks.push({
        type: "coupon_list",
        data: {
          coupons: coupons.map((c: any) => ({
            code: c.code,
            description: c.description,
            minCartValue: typeof c.minCartValue === "number" ? c.minCartValue : undefined,
            minCartValueFormatted: typeof c.minCartValue === "number" && c.minCartValue > 0 ? fmt(c.minCartValue) : undefined,
            expiresAt: c.expiresAt ?? null,
          })),
          progressive: progressive ? { maxPercent: progressive.maxPercent, description: progressive.description } : undefined,
          advancedRules: advancedRules.map((r: any) => ({ label: r.label })),
        }
      } as any);
    }
  }

  // Failed narration does not invalidate an already validated catalog read.
  // Keep the rejected model text discarded and describe only published blocks.
  // Writes and unknown outcomes retain their existing terminal handling.
  const readTools = new Set(["search_products", "get_product_details", "compare_products", "get_product_availability", "get_similar_products", "get_daily_deals", "list_categories", "get_cart", "get_reviews", "get_product_questions", "get_wishlist", "get_faq", "get_store_policies", "get_buyer_profile"]);
  const canonicalSearch = storefrontToolOutputSchemas.search_products.safeParse(toolResults.search_products);
  const onlyReads = Object.keys(toolResults).length > 0 && Object.keys(toolResults).every(name => readTools.has(name));
  let canonicalReadMessage: true | undefined;
  const comparison = storefrontToolOutputSchemas.compare_products.safeParse(toolResults.compare_products);
  if (onlyReads && comparison.success && comparison.data.requiresProductNames) {
    finalContent = comparison.data.message ?? (comparison.data.missingProductNames?.length
      ? `Não localizei uma correspondência exata para: ${comparison.data.missingProductNames.join(", ")}. Quais produtos disponíveis você quer comparar?`
      : comparison.data.comparison.length === 1
        ? `Qual outro produto você quer comparar com ${comparison.data.comparison[0]!.name}?`
        : "Quais produtos você quer comparar? Escolha os itens no catálogo ou me diga os nomes.");
    canonicalReadMessage = true;
  }
  // A declared limit/unknown criterion must survive even a fluent model reply.
  // The evidence is emitted by the shared canonical handler, never by the LLM.
  if (onlyReads && canonicalSearch.success && canonicalSearch.data.searchEvidence && !skipProductCarousel) {
    finalContent = canonicalSearch.data.searchEvidence.message;
    canonicalReadMessage = true;
  }
  if ((!finalContent || finalContent === STOREFRONT_CONTRACT_FALLBACK) && Object.keys(toolResults).every(name => readTools.has(name))) {
    const policy = storefrontToolOutputSchemas.get_store_policies.safeParse(toolResults.get_store_policies);
    if (policy.success && policy.data.configured === false && "message" in policy.data && policy.data.message)
      finalContent = policy.data.message;
    if (blocks.some(block => block.type === "product_comparison")) finalContent = "Confira a comparação dos produtos selecionados.";
    else if (blocks.some(block => block.type === "product_card")) finalContent = "Veja os detalhes publicados deste produto.";
    else if (blocks.some(block => block.type === "product_carousel" && block.data.products.length)) finalContent = "Encontrei estas opções no catálogo da loja.";
    else if (input.searchPurpose !== "lookup" && canonicalSearch.success && !canonicalSearch.data.products.length)
      finalContent = "🔎 Não encontrei produtos para essa consulta. Podemos ajustar o nome ou os critérios?";
    else {
      const reviews = storefrontToolOutputSchemas.get_reviews.safeParse(toolResults.get_reviews);
      if (reviews.success) {
        finalContent = reviews.data.reviews.length
          ? "⭐ Confira as avaliações publicadas para essa seleção."
          : "⭐ Não há avaliações publicadas para essa seleção. Não consigo confirmar uma nota a partir de avaliações ausentes.";
        canonicalReadMessage = true;
      }
    }
  }
  return { blocks, finalContent, ...(canonicalReadMessage ? { canonicalReadMessage } : {}) };
}
