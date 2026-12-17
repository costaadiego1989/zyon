import { dashboardJson } from "../http/client.js";

export interface ProductCategoryDTO {
  id: string;
  merchant_id: string;
  name: string;
  slug: string;
  parent_id: string | null;
  description: string | null;
  image_url: string | null;
  is_active: boolean;
  sort_order: number;
  product_count: number;
  deletion_impact?: string;
  created_at: string;
  updated_at: string;
}

export interface CreateCategoryInput {
  is_active?: boolean;
  name: string;
  slug?: string;
  parent_id?: string;
  description?: string;
  image_url?: string;
}

export interface UpdateCategoryInput {
  name?: string;
  parent_id?: string | null;
  description?: string;
  image_url?: string;
  is_active?: boolean;
  sort_order?: number;
}

export interface ProductVariant {
  id: string;
  sku: string;
  attributes: Record<string, string>;
  barcode?: string;
  weightGrams?: number;
  lengthCm?: number;
  widthCm?: number;
  heightCm?: number;
  isActive: boolean;
  basePriceInCents: number;
  costInCents?: number;
  taxPercent: number;
  currency: string;
  stockQuantity: number;
  stockReserved: number;
  media: Array<{ id: string; url: string; type: "IMAGE" | "VIDEO"; alt?: string; order: number }>;
}

export interface Product {
  id: string;
  merchantId: string;
  name: string;
  description?: string;
  type?: string;
  metadata?: Record<string, unknown>;
  categoryId?: string;
  isActive: boolean;
  seoTitle?: string;
  metaDescription?: string;
  slug?: string;
  ogTitle?: string;
  ogDescription?: string;
  twitterCard?: string;
  keywords?: string[];
  seoGeneratedAt?: string;
  createdAt: string;
  updatedAt: string;
  variants: ProductVariant[];
  averageRating?: number;
  reviewCount?: number;
}

export interface ProductSearchResult {
  products: Product[];
  nextCursor?: string;
  total: number;
  totals?: { total: number; inStock: number; inactive: number };
}

export interface CreateProductPayload {
  isActive?: boolean;
  name: string;
  description?: string;
  type?: string;
  metadata?: Record<string, unknown>;
  categoryId?: string;
  variants: Array<{
    sku: string;
    attributes?: Record<string, string>;
    barcode?: string;
    weightGrams?: number;
    lengthCm?: number;
    widthCm?: number;
    heightCm?: number;
    basePriceInCents: number;
    costInCents?: number;
    taxPercent?: number;
    currency?: string;
    stockQuantity?: number;
  }>;
}

export interface UpdateProductPayload {
  name?: string;
  description?: string;
  type?: string;
  metadata?: Record<string, unknown>;
  categoryId?: string;
  isActive?: boolean;
  seoTitle?: string;
  metaDescription?: string;
  slug?: string;
  ogTitle?: string;
  ogDescription?: string;
  twitterCard?: string;
  keywords?: string[];
}

export type PromotionDiscountType = "percent" | "fixed";

export interface CreatePromotionPayload {
  variantId?: string;
  categoryId?: string;
  couponId?: string | null;
  discountType?: PromotionDiscountType | null;
  /** For "fixed" this is in CENTS; for "percent" it is 0-100. */
  discountValue?: number | null;
  promoPriceInCents?: number | null;
  isActive?: boolean;
  startsAt: string;
  endsAt: string;
}

export type UpdatePromotionPayload = Partial<CreatePromotionPayload>;

export interface ProductPromotion {
  id: string;
  productId?: string;
  variantId?: string | null;
  categoryId?: string | null;
  couponId?: string | null;
  discountType?: PromotionDiscountType | null;
  discountValue?: number | null;
  promoPriceInCents?: number | null;
  isActive: boolean;
  startsAt: string;
  endsAt: string;
  createdAt?: string;
  updatedAt?: string;
}

/** An advanced rule as consumed by the product advanced-rules endpoint. */
export interface ProductAdvancedRule {
  productId?: string;
  id: string;
  name: string;
  conditions: Array<{ field: string; operator: string; value: string | number | boolean }>;
  action: { type: string; params: Record<string, string | number> };
  enabled: boolean;
  priority: number;
}

export interface UpsertProductAdvancedRulesPayload {
  rules: ProductAdvancedRule[];
  productSkus: string[];
}

export interface UploadSpreadsheetImportInput {
  fileName: string;
  mimeType: string;
  base64: string;
}

export interface UploadSpreadsheetImportResult {
  jobId: string;
  status: string;
}

export type ImportJobStatusValue = "queued" | "processing" | "completed" | "failed";

export interface ImportJobError {
  row: number;
  sku?: string;
  reason: string;
}

export interface ImportJobStatus {
  erpSummary?: { queued: number; running: number; completed: number; blocked: number; uncertain: number; failed: number; superseded: number };
  id: string;
  status: ImportJobStatusValue;
  totalRows?: number;
  successRows?: number;
  failedRows?: number;
  columnMapping?: Record<string, string>;
  errors?: ImportJobError[];
  fileName?: string;
  finishedAt?: string | null;
}

export function catalogEndpoints(base: string, f: typeof fetch) {
  return {
    listProducts(
      merchantId: string,
      opts: { query?: string; categoryId?: string; inStockOnly?: boolean; status?: "all" | "active" | "inactive"; limit?: number; cursor?: string; offset?: number } = {},
    ): Promise<ProductSearchResult> {
      const params = new URLSearchParams();
      if (opts.query) params.set("query", opts.query);
      if (opts.categoryId) params.set("categoryId", opts.categoryId);
      if (opts.inStockOnly) params.set("inStockOnly", "true");
      if (opts.status) params.set("status", opts.status);
      if (opts.limit) params.set("limit", String(opts.limit));
      if (opts.cursor) params.set("cursor", opts.cursor);
      if (opts.offset != null) params.set("offset", String(opts.offset));
      const qs = params.toString();
      return dashboardJson<ProductSearchResult>(
        base,
        `/merchants/${encodeURIComponent(merchantId)}/products${qs ? `?${qs}` : ""}`,
        { method: "GET" },
        f,
      );
    },
    getProduct(merchantId: string, productId: string): Promise<Product> {
      return dashboardJson<Product>(
        base,
        `/merchants/${encodeURIComponent(merchantId)}/products/${encodeURIComponent(productId)}`,
        { method: "GET" },
        f,
      );
    },
    createProduct(merchantId: string, payload: CreateProductPayload): Promise<Product> {
      return dashboardJson<Product>(
        base,
        `/merchants/${encodeURIComponent(merchantId)}/products`,
        { method: "POST", jsonBody: payload },
        f,
      );
    },
    importProductRow(merchantId: string, payload: CreateProductPayload): Promise<{ productId: string; action: "created" | "updated"; stock: "committed" | "not_applicable"; events: "queued"; erp: { status: string; queued: number; blocked: number } }> {
      return dashboardJson(
        base,
        `/merchants/${encodeURIComponent(merchantId)}/products/import-row`,
        { method: "POST", jsonBody: payload },
        f,
      );
    },
    updateProduct(merchantId: string, productId: string, payload: UpdateProductPayload): Promise<Product> {
      return dashboardJson<Product>(
        base,
        `/merchants/${encodeURIComponent(merchantId)}/products/${encodeURIComponent(productId)}`,
        { method: "PUT", jsonBody: payload },
        f,
      );
    },
    deleteProduct(merchantId: string, productId: string): Promise<{ deleted: boolean }> {
      return dashboardJson<{ deleted: boolean }>(
        base,
        `/merchants/${encodeURIComponent(merchantId)}/products/${encodeURIComponent(productId)}`,
        { method: "DELETE" },
        f,
      );
    },
    replaceProductVariants(merchantId: string, productId: string, variants: Array<{ id?: string; sku: string; attributes: Record<string, string>; basePriceInCents: number; costInCents?: number | null; stockQuantity?: number; weightGrams?: number; lengthCm?: number; widthCm?: number; heightCm?: number }>, product?: UpdateProductPayload): Promise<{ variants: Array<{ id: string; sku: string; stockQuantity: number }> }> {
      return dashboardJson(base, `/merchants/${encodeURIComponent(merchantId)}/products/${encodeURIComponent(productId)}/variants`, { method: "PUT", jsonBody: { variants, ...(product ? { product } : {}) } }, f);
    },
    updateVariant(merchantId: string, productId: string, variantId: string, data: { sku?: string; attributes?: Record<string, string>; basePriceInCents?: number; costInCents?: number | null; stockQuantity?: number; weightGrams?: number | null; lengthCm?: number | null; widthCm?: number | null; heightCm?: number | null }): Promise<unknown> {
      return dashboardJson(
        base,
        `/merchants/${encodeURIComponent(merchantId)}/products/${encodeURIComponent(productId)}/variants/${encodeURIComponent(variantId)}`,
        { method: "PUT", jsonBody: data },
        f,
      );
    },
    uploadProductMedia(merchantId: string, variantId: string, imageBase64: string): Promise<{ id: string; url: string }> {
      return dashboardJson<{ id: string; url: string }>(
        base,
        `/merchants/${encodeURIComponent(merchantId)}/products/media`,
        { method: "POST", jsonBody: { variantId, image: imageBase64 } },
        f,
      );
    },
    deleteProductMedia(merchantId: string, mediaId: string): Promise<{ deleted: boolean }> {
      return dashboardJson<{ deleted: boolean }>(
        base,
        `/merchants/${encodeURIComponent(merchantId)}/products/media/${encodeURIComponent(mediaId)}`,
        { method: "DELETE" },
        f,
      );
    },
    listCategories(merchantId: string): Promise<ProductCategoryDTO[]> {
      return dashboardJson<ProductCategoryDTO[]>(
        base,
        `/merchants/${encodeURIComponent(merchantId)}/categories`,
        { method: "GET" },
        f,
      );
    },
    createCategory(merchantId: string, data: CreateCategoryInput): Promise<ProductCategoryDTO> {
      return dashboardJson<ProductCategoryDTO>(
        base,
        `/merchants/${encodeURIComponent(merchantId)}/categories`,
        { method: "POST", jsonBody: data },
        f,
      );
    },
    updateCategory(merchantId: string, id: string, data: UpdateCategoryInput): Promise<ProductCategoryDTO> {
      return dashboardJson<ProductCategoryDTO>(
        base,
        `/merchants/${encodeURIComponent(merchantId)}/categories/${encodeURIComponent(id)}`,
        { method: "PUT", jsonBody: data },
        f,
      );
    },
    deleteCategory(merchantId: string, id: string, confirmation?: { destination_id?: string; impact?: string }): Promise<void> {
      return dashboardJson<void>(
        base,
        `/merchants/${encodeURIComponent(merchantId)}/categories/${encodeURIComponent(id)}`,
        { method: "DELETE", jsonBody: confirmation },
        f,
      );
    },
    reorderCategories(merchantId: string, items: Array<{ id: string; sort_order: number }>): Promise<void> {
      return dashboardJson<void>(
        base,
        `/merchants/${encodeURIComponent(merchantId)}/categories/reorder`,
        { method: "PATCH", jsonBody: { items } },
        f,
      );
    },
    generateDescription(merchantId: string, data: { name: string; notes?: string; type?: string }): Promise<{ description: string }> {
      return dashboardJson<{ description: string }>(
        base,
        `/merchants/${encodeURIComponent(merchantId)}/products/generate-description`,
        { method: "POST", jsonBody: data },
        f,
      );
    },
    generateProductSeo(merchantId: string, productId: string, tone?: string): Promise<{ seoTitle: string; metaDescription: string; slug: string; ogTitle: string; ogDescription: string; keywords: string[] }> {
      return dashboardJson(
        base,
        `/merchants/${encodeURIComponent(merchantId)}/products/${encodeURIComponent(productId)}/generate-seo`,
        { method: "POST", jsonBody: { tone } },
        f,
      );
    },
    createPromotion(merchantId: string, productId: string, payload: CreatePromotionPayload): Promise<ProductPromotion> {
      return dashboardJson<ProductPromotion>(
        base,
        `/merchants/${encodeURIComponent(merchantId)}/products/${encodeURIComponent(productId)}/promotion`,
        { method: "POST", jsonBody: payload },
        f,
      );
    },
    listProductPromotions(merchantId: string, productId: string): Promise<{ promotions: ProductPromotion[] }> {
      return dashboardJson<{ promotions: ProductPromotion[] }>(
        base,
        `/merchants/${encodeURIComponent(merchantId)}/products/${encodeURIComponent(productId)}/promotion`,
        { method: "GET" },
        f,
      );
    },
    updatePromotion(merchantId: string, productId: string, promoId: string, payload: UpdatePromotionPayload): Promise<ProductPromotion> {
      return dashboardJson<ProductPromotion>(
        base,
        `/merchants/${encodeURIComponent(merchantId)}/products/${encodeURIComponent(productId)}/promotion/${encodeURIComponent(promoId)}`,
        { method: "PUT", jsonBody: payload },
        f,
      );
    },
    togglePromotion(merchantId: string, productId: string, promoId: string, isActive: boolean): Promise<ProductPromotion> {
      return dashboardJson<ProductPromotion>(
        base,
        `/merchants/${encodeURIComponent(merchantId)}/products/${encodeURIComponent(productId)}/promotion/${encodeURIComponent(promoId)}/toggle`,
        { method: "PATCH", jsonBody: { isActive } },
        f,
      );
    },
    deletePromotion(merchantId: string, productId: string, promoId: string): Promise<{ deleted: boolean }> {
      return dashboardJson<{ deleted: boolean }>(
        base,
        `/merchants/${encodeURIComponent(merchantId)}/products/${encodeURIComponent(productId)}/promotion/${encodeURIComponent(promoId)}`,
        { method: "DELETE" },
        f,
      );
    },
    getProductAdvancedRules(merchantId: string, productId: string): Promise<{ rules: ProductAdvancedRule[] }> {
      return dashboardJson(base, `/merchants/${encodeURIComponent(merchantId)}/products/${encodeURIComponent(productId)}/advanced-rules`, { method: "GET" }, f);
    },
    upsertProductAdvancedRules(merchantId: string, productId: string, payload: UpsertProductAdvancedRulesPayload): Promise<unknown> {
      return dashboardJson<unknown>(
        base,
        `/merchants/${encodeURIComponent(merchantId)}/products/${encodeURIComponent(productId)}/advanced-rules`,
        { method: "PUT", jsonBody: payload },
        f,
      );
    },
    uploadSpreadsheetImport(merchantId: string, payload: UploadSpreadsheetImportInput): Promise<UploadSpreadsheetImportResult> {
      return dashboardJson<UploadSpreadsheetImportResult>(
        base,
        `/merchants/${encodeURIComponent(merchantId)}/products/import`,
        { method: "POST", jsonBody: payload },
        f,
      );
    },
    getImportJob(merchantId: string, jobId: string): Promise<ImportJobStatus> {
      return dashboardJson<ImportJobStatus>(
        base,
        `/merchants/${encodeURIComponent(merchantId)}/products/import/${encodeURIComponent(jobId)}`,
        { method: "GET" },
        f,
      );
    },
    getProductsWithLayoutStatus(merchantId: string): Promise<ProductLayoutStatusResult> {
      return dashboardJson<ProductLayoutStatusResult>(
        base,
        `/merchants/${encodeURIComponent(merchantId)}/products/layout-status`,
        { method: "GET" },
        f,
      );
    },
  };
}

/**
 * Aggregate layout summary for one product — surfaced on the
 * Catalog → Advanced Layout list page (R5 of the Advanced Product
 * Layout spec). Each entry tells the merchant whether a product
 * already has content (and how much) before they jump into the
 * per-product BlockEditor.
 */
export interface ProductLayoutStatusEntry {
  productId: string;
  blockCount: number;
  enabledBlockCount: number;
  faqCount: number;
  testimonialCount: number;
  videoCount: number;
  lastUpdatedAt: string | null;
}

export interface ProductLayoutStatusResult {
  entries: ProductLayoutStatusEntry[];
  total: number;
}
