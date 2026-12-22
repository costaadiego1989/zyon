"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { FiChevronLeft, FiChevronRight, FiHeart, FiPackage, FiStar } from "react-icons/fi";
import type { ProductCarouselBlock as ProductCarouselBlockType, ProductCardBlock } from "@/lib/types";
import { productsApi } from "@/lib/api/api-client";
import RuleNotices from "./RuleNotices";
import ImageSlideshow from "../ImageSlideshow";
import styles from "./ProductCarouselBlock.module.css";
import type { StorefrontReadUiAction } from "@zyon/shared-types";
import { assertStorefrontReadUiAction } from "@/lib/storefront-read-ui-action";

const currency = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const variantIdPattern = /^[A-Za-z0-9_-]{1,191}$/;

export default function ProductCarouselBlock({ block, onQuickReply }: {
  block: ProductCarouselBlockType;
  onQuickReply?: (option: string, uiAction?: StorefrontReadUiAction) => void;
}) {
  const { data } = block;
  const scrollRef = useRef<HTMLDivElement>(null);
  const observerRef = useRef<HTMLDivElement>(null);
  const trackId = useId();
  const [scrollEdges, setScrollEdges] = useState({ previous: false, next: false });
  const [products, setProducts] = useState<ProductCardBlock["data"][]>(data.products);
  const [cursor, setCursor] = useState(data.nextCursor);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const loading = useRef(false);
  const loadMore = useCallback(async () => {
    if (!cursor || loading.current || !data.merchantId) return;
    loading.current = true;
    setLoadingMore(true);
    setLoadError(false);
    try {
      const result = await productsApi.list(data.merchantId, { query: data.query, categoryId: data.categoryId, limit: 10, cursor });
      // Public catalog uses reais. Conversation blocks use cents.
      const next = result.products.map(p => ({
        ...p, price: Math.round(p.price * 100), priceFormatted: currency.format(p.price),
        originalPrice: p.originalPrice == null ? undefined : Math.round(p.originalPrice * 100),
        variants: p.variants?.map(variant => ({ ...variant, name: variant.value })),
      }));
      setProducts((previous) => [...previous, ...next.filter((p) => !previous.some((existing) => existing.id === p.id))]);
      setCursor(result.nextCursor ?? undefined);
    } catch { setLoadError(true); }
    finally { loading.current = false; setLoadingMore(false); }
  }, [cursor, data.merchantId, data.query, data.categoryId]);

  useEffect(() => {
    const track = scrollRef.current;
    if (!track) return;
    const updateEdges = () => setScrollEdges({
      previous: track.scrollLeft > 2,
      next: track.scrollLeft + track.clientWidth < track.scrollWidth - 2,
    });
    updateEdges();
    track.addEventListener("scroll", updateEdges, { passive: true });
    const observer = new ResizeObserver(updateEdges);
    observer.observe(track);
    return () => {
      track.removeEventListener("scroll", updateEdges);
      observer.disconnect();
    };
  }, [products.length, cursor, loadError]);

  useEffect(() => {
    const target = observerRef.current;
    if (!target || loadError) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries[0]?.isIntersecting && cursor && !loadingMore) void loadMore();
    }, { root: scrollRef.current, rootMargin: "0px 120px", threshold: 0.1 });
    observer.observe(target);
    return () => observer.disconnect();
  }, [cursor, loadingMore, loadError, loadMore]);

  const scroll = (direction: number) => {
    const track = scrollRef.current;
    if (track) track.scrollBy({ left: direction * (track.firstElementChild?.getBoundingClientRect().width ?? 250) + direction * 16, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  };

  return <section className={styles.carousel} aria-label="Produtos da loja">
    {products.length > 1 ? <div className={styles.navigation}>
      <span>{products.length} produtos</span>
    </div> : null}
    <div className={styles.slider}>
    <div id={trackId} ref={scrollRef} className={styles.track} tabIndex={0} aria-label="Lista de produtos; deslize para explorar">
      {products.map((product) => {
        const images = product.images?.length ? product.images : product.image ? [product.image] : [];
        const details = () => {
          const uiAction: StorefrontReadUiAction = { tool: "get_product_details", args: { productId: product.id } };
          assertStorefrontReadUiAction(uiAction);
          onQuickReply?.("Detalhes " + product.name, uiAction);
        };
        const customizable = (product.variants?.length ?? 0) > 1 || (product.optionGroups?.length ?? 0) > 0;
        const singleVariantId = product.variants?.length === 1 && variantIdPattern.test(product.variants[0].id)
          ? product.variants[0].id
          : undefined;
        const addToCart = () => onQuickReply?.(singleVariantId
          ? `Adicionar ${product.name} ao carrinho [variantId:${singleVariantId}]`
          : "Adicionar " + product.name + " ao carrinho");
        return <article key={product.id} className={styles.card} data-aacp-carousel-product={product.id}>
          <div className={styles.media} onClick={details}>
            {images.length ? <ImageSlideshow images={images} alt={product.name} objectFit="cover" /> : <div className={styles.noImage}><FiPackage aria-hidden="true" /><span>Imagem indisponível</span></div>}
            <span className={styles.stock} data-available={product.inStock}>{product.inStock ? "Pronta entrega" : "Indisponível"}</span>
            {product.originalPrice != null && product.originalPrice > product.price && product.source !== "marketplace" &&
              <span className={styles.discount}>Promoção{Math.floor(product.discountPercent ?? 0) > 0 ? ` −${Math.floor(product.discountPercent!)}%` : ""}</span>}
            <button data-neu="control" type="button" className={styles.wishlist} aria-label={"Adicionar " + product.name + " à lista de desejos"} onClick={(event) => { event.stopPropagation(); onQuickReply?.("Adicionar " + product.name + " à lista de desejos"); }}><FiHeart aria-hidden="true" /></button>
          </div>
          <div className={styles.body}>
            <h4><button data-neu="text" type="button" onClick={details}>{product.name}</button></h4>
            {product.description ? <p className={styles.description}>{product.description}</p> : null}
            <div className={styles.rating}>
              {product.rating != null && (product.reviewCount ?? 0) > 0 ? <><FiStar aria-hidden="true" /><strong>{product.rating.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}</strong><span>({product.reviewCount} avaliações)</span></> : <span>Ainda sem avaliações</span>}
            </div>
            {product.variants && product.variants.length > 1 ? <div className={styles.variants}>{product.variants.slice(0, 3).map((variant) => <span key={variant.id}>{variant.value}</span>)}{product.variants.length > 3 ? <span>+{product.variants.length - 3}</span> : null}</div> : null}
            <div className={styles.price}>{product.originalPrice != null && product.originalPrice > product.price && product.source !== "marketplace" &&
              <del>{product.originalPriceFormatted ?? currency.format(product.originalPrice / 100)}</del>}<strong>{product.priceFormatted}</strong></div>
            {product.source === "marketplace" && product.sellerName ? <p className={styles.seller}>Vendido por {product.sellerName}</p> : null}
            <RuleNotices notices={product.ruleNotices} />
            <div className={styles.ctas}>
              <button data-neu="control" type="button" onClick={details}>Saber mais</button>
              <button data-neu="primary" type="button" className={styles.buy} disabled={!product.inStock} onClick={() => customizable ? details() : addToCart()}>{customizable ? "Escolher opções" : "Adicionar ao carrinho"}</button>
            </div>
          </div>
        </article>;
      })}
      {cursor ? <div ref={observerRef} className={styles.more} role="status">{loadError ? <><span>Não foi possível carregar mais produtos.</span><button data-neu="control" type="button" onClick={() => void loadMore()}>Tentar novamente</button></> : loadingMore ? "Carregando…" : "Mais produtos"}</div> : null}
    </div>
    {products.length > 1 ? <>
      <button data-neu="control" className={`${styles.arrow} ${styles.previous}`} type="button" aria-label="Produtos anteriores" aria-controls={trackId} disabled={!scrollEdges.previous} onClick={() => scroll(-1)}><FiChevronLeft aria-hidden="true" /></button>
      <button data-neu="control" className={`${styles.arrow} ${styles.next}`} type="button" aria-label="Próximos produtos" aria-controls={trackId} disabled={!scrollEdges.next} onClick={() => scroll(1)}><FiChevronRight aria-hidden="true" /></button>
    </> : null}
    </div>
  </section>;
}
