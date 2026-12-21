import { Module } from "@nestjs/common";
import { GraphRagModule } from "../graph-rag/graph-rag.module.js";
import { GRAPH_RETRIEVAL, type GraphRetrievalPort } from "../graph-rag/domain/graph-rag.port.js";
import { GRAPH_CATALOG_SOURCES, type GraphCatalogSourcesPort } from "../graph-rag/domain/public-graph-sources.port.js";
import { GraphCatalogSearch } from "./infrastructure/graph-catalog-search.js";
import { PublicGraphCatalogSources } from "./infrastructure/public-graph-catalog.sources.js";
import type { PrismaClient } from "@prisma/client";
import { BillingPlanMeteringService, PlanLimitGuard } from "../payment/infrastructure/billing/billing-plan-guard.js";
import { CommerceModule } from "../commerce/commerce.module.js";
import { IntegrationsModule } from "../integrations/integrations.module.js";
import { CheckoutPersistenceModule } from "../checkout/checkout-persistence.module.js";
import { MerchantModule } from "../merchant/merchant.module.js";
import { ExperimentsModule } from "../experiments/experiments.module.js";
import { PersistenceModule, PRISMA_CLIENT } from "../../shared/persistence/persistence.module.js";
import { DOMAIN_EVENT_BUS, type DomainEventBus } from "../../shared/events/domain-event-bus.port.js";
import { RedisModule } from "../../shared/cache/redis.module.js";
import { EmbedTokenService } from "../embed/domain/embed-token.service.js";
import { EmbedAuthGuard } from "../embed/presentation/http/embed-auth.guard.js";
import { EmbedCheckoutGuardHelper } from "../embed/presentation/http/embed-checkout.controller.js";
import { AddStorefrontItemUseCase } from "./application/add-storefront-item.use-case.js";
import { SearchStorefrontProductsUseCase } from "./application/search-storefront-products.use-case.js";
import { AddProductUseCase } from "./application/use-cases/add-product.use-case.js";
import { ProcessSpreadsheetImportUseCase } from "./application/use-cases/process-spreadsheet-import.use-case.js";
import { EnqueueSpreadsheetImportUseCase } from "./application/use-cases/enqueue-spreadsheet-import.use-case.js";
import { GetImportJobUseCase } from "./application/use-cases/get-import-job.use-case.js";
import { IMPORT_JOB_REPOSITORY } from "./domain/ports/import-job-repository.port.js";
import { IMPORT_QUEUE } from "./domain/ports/import-queue.port.js";
import { SPREADSHEET_PARSER } from "./domain/ports/spreadsheet-parser.port.js";
import { COLUMN_MAPPER } from "./domain/ports/column-mapper.port.js";
import { PrismaImportJobRepository } from "./infrastructure/repositories/prisma-import-job.repository.js";
import { CsvXlsxParserAdapter } from "./infrastructure/csv-xlsx-parser.adapter.js";
import { DeterministicColumnMapper } from "./infrastructure/adapters/deterministic-column-mapper.adapter.js";
import { LlmColumnMapper } from "./infrastructure/adapters/llm-column-mapper.adapter.js";
import { CompositeColumnMapper } from "./infrastructure/adapters/composite-column-mapper.adapter.js";
import { SpreadsheetImportScheduler, SpreadsheetImportWorker } from "./infrastructure/jobs/spreadsheet-import.job.js";
import { SpreadsheetImportController } from "./presentation/http/spreadsheet-import.controller.js";
import { CHAT_COMPLETION_PORT } from "../support/domain/ports/chat-completion.port.js";
import { OpenAIChatAdapter } from "../support/infrastructure/openai-chat.adapter.js";
import { S3UploadService } from "../../shared/storage/s3-upload.service.js";
import { SearchProductsUseCase } from "./application/use-cases/search-products.use-case.js";
import { ListPublicStorefrontProductsUseCase } from "./application/use-cases/list-public-storefront-products.use-case.js";
import { ReserveStockUseCase } from "./application/use-cases/reserve-stock.use-case.js";
import { ConfirmStockUseCase } from "./application/use-cases/confirm-stock.use-case.js";
import { GetProductUseCase } from "./application/use-cases/get-product.use-case.js";
import { UpdateProductUseCase } from "./application/use-cases/update-product.use-case.js";
import { DeleteProductUseCase } from "./application/use-cases/delete-product.use-case.js";
import { IndexProductEmbeddingUseCase } from "./application/use-cases/index-product-embedding.use-case.js";
import { ListCategoriesUseCase } from "./application/use-cases/list-categories.use-case.js";
import { CreateCategoryUseCase } from "./application/use-cases/create-category.use-case.js";
import { UpdateCategoryUseCase } from "./application/use-cases/update-category.use-case.js";
import { DeleteCategoryUseCase } from "./application/use-cases/delete-category.use-case.js";
import { ReorderCategoriesUseCase } from "./application/use-cases/reorder-categories.use-case.js";
import { GenerateProductSeoUseCase } from "./application/use-cases/generate-product-seo.use-case.js";
import { STOREFRONT_CATALOG_PORT } from "./domain/ports/storefront-catalog.port.js";
import { CROSS_SELL_RESOLVER_PORT } from "./domain/ports/cross-sell-resolver.port.js";
import { PRODUCT_PROMOTION_REPOSITORY } from "./domain/ports/product-promotion-repository.port.js";
import { PRODUCT_CONTENT_REPOSITORY } from "./domain/ports/product-content-repository.port.js";
import { PRODUCT_FAQ_REPOSITORY } from "./domain/ports/product-faq-repository.port.js";
import { PRODUCT_TESTIMONIAL_REPOSITORY } from "./domain/ports/product-testimonial-repository.port.js";
import { PRODUCT_VIDEO_REPOSITORY } from "./domain/ports/product-video-repository.port.js";
import { PrismaProductContentRepository } from "./infrastructure/repositories/prisma-product-content.repository.js";
import { PrismaProductFaqRepository } from "./infrastructure/repositories/prisma-product-faq.repository.js";
import { PrismaProductTestimonialRepository } from "./infrastructure/repositories/prisma-product-testimonial.repository.js";
import { PrismaProductVideoRepository } from "./infrastructure/repositories/prisma-product-video.repository.js";
import { GetProductContentUseCase } from "./application/use-cases/get-product-content.use-case.js";
import { PublishProductContentUseCase } from "./application/use-cases/publish-product-content.use-case.js";
import { ModerateProductTestimonialUseCase } from "./application/use-cases/moderate-product-testimonial.use-case.js";
import { ModerateProductVideoUseCase } from "./application/use-cases/moderate-product-video.use-case.js";
import {
  ProductContentMetricsService,
  PRODUCT_CONTENT_METRICS,
} from "./application/services/product-content-metrics.service.js";
import {
  ProductContentMetricsAdapter,
  PRODUCT_CONTENT_METRICS_ADAPTER,
} from "./infrastructure/metrics/product-content-metrics.adapter.js";
import { ProductContentCdnPurgeHandler } from "../../shared/messaging/handlers/product-content-cdn-purge.handler.js";
import { RevertProductContentUseCase } from "./application/use-cases/revert-product-content.use-case.js";
import { ProductContentHistoryController } from "./presentation/http/product-content.controller.js";
import { TenantStorefrontCatalogAdapter } from "./infrastructure/tenant-storefront-catalog.adapter.js";
import { DefaultCrossSellResolverAdapter } from "./infrastructure/default-cross-sell-resolver.adapter.js";
import { CATALOG_CACHE } from "./domain/ports/catalog-cache.port.js";
import { CatalogCacheService } from "./infrastructure/cache/catalog-cache.service.js";
import { PrismaProductRepository } from "./infrastructure/repositories/prisma-product.repository.js";
import { PrismaServiceProfessionalRepository } from "./infrastructure/repositories/prisma-service-professional.repository.js";
import { ServiceProfessionalsController } from "./presentation/http/service-professionals.controller.js";
import { ServiceProfessionalEligibilityController } from "./presentation/http/service-professional-eligibility.controller.js";
import { ServiceAvailabilityController } from "./presentation/http/service-availability.controller.js";
import { ServiceAvailabilityManagementController } from "./presentation/http/service-availability-management.controller.js";
import { SaveProfessionalAvailabilityUseCase } from "./application/save-professional-availability.use-case.js";
import { SaveAvailabilityExceptionUseCase } from "./application/save-availability-exception.use-case.js";
import { PrismaStockRepository } from "./infrastructure/repositories/prisma-stock.repository.js";
import { PrismaProductPromotionRepository } from "./infrastructure/repositories/prisma-product-promotion.repository.js";
import { EmbeddingService } from "./infrastructure/services/embedding.service.js";
import { StockExpiryWorker, CatalogStockExpiryScheduler } from "./infrastructure/jobs/stock-expiry.job.js";
import { PromotionExpiryScheduler, PromotionExpiryWorker } from "./infrastructure/jobs/promotion-expiry.job.js";
import { WidgetCatalogController } from "./presentation/http/widget-catalog.controller.js";
import { StoreBuilderCatalogController } from "./presentation/http/catalog.controller.js";
import { ProductPromotionController } from "./presentation/http/product-promotion.controller.js";
import { ProductContentController } from "./presentation/http/product-content.controller.js";
import { CreateProductPromotionUseCase } from "./application/use-cases/create-product-promotion.use-case.js";
import { UpdateProductPromotionUseCase } from "./application/use-cases/update-product-promotion.use-case.js";
import { ToggleProductPromotionUseCase } from "./application/use-cases/toggle-product-promotion.use-case.js";
import { DeleteProductPromotionUseCase } from "./application/use-cases/delete-product-promotion.use-case.js";
import { UpsertProductAdvancedRulesUseCase } from "./application/use-cases/upsert-product-advanced-rules.use-case.js";
import { CheckoutSettingsModule } from "../checkout-settings/checkout-settings.module.js";
import { CatalogVariantService } from "./application/services/catalog-variant.service.js";
import { SubmitCustomerTestimonialUseCase } from "./application/use-cases/submit-customer-testimonial.use-case.js";
import { SubmitCustomerVideoUseCase } from "./application/use-cases/submit-customer-video.use-case.js";
import { ModerationController } from "./presentation/http/moderation.controller.js";
import { ProductLayoutStatusController } from "./presentation/http/product-layout-status.controller.js";
import { ListProductLayoutStatusUseCase } from "./application/use-cases/list-product-layout-status.use-case.js";
import { ListMerchantProductReviewsUseCase } from "./application/use-cases/list-merchant-product-reviews.use-case.js";

@Module({
  imports: [
    GraphRagModule,
    CommerceModule,
    IntegrationsModule,
    CheckoutPersistenceModule,
    MerchantModule,
    PersistenceModule,
    RedisModule,
    ExperimentsModule,
    CheckoutSettingsModule,
  ],
  // Static product collections must precede /products/:pid in the Express router.
  controllers: [WidgetCatalogController, ProductLayoutStatusController, StoreBuilderCatalogController, ProductPromotionController, SpreadsheetImportController, ModerationController, ProductContentHistoryController, ProductContentController, ServiceAvailabilityManagementController, ServiceAvailabilityController, ServiceProfessionalEligibilityController, ServiceProfessionalsController],
  providers: [
    { provide: SaveAvailabilityExceptionUseCase, useFactory: (prisma: PrismaClient, events: DomainEventBus) => new SaveAvailabilityExceptionUseCase(prisma, events), inject: [PRISMA_CLIENT, DOMAIN_EVENT_BUS] },
    { provide: SaveProfessionalAvailabilityUseCase, useFactory: (prisma: PrismaClient, events: DomainEventBus) => new SaveProfessionalAvailabilityUseCase(prisma, events), inject: [PRISMA_CLIENT, DOMAIN_EVENT_BUS] },
    { provide: PrismaServiceProfessionalRepository, useFactory: (prisma: PrismaClient) => new PrismaServiceProfessionalRepository(prisma), inject: [PRISMA_CLIENT] },
    { provide: GRAPH_CATALOG_SOURCES, useFactory: (prisma: PrismaClient) => new PublicGraphCatalogSources(prisma), inject: [PRISMA_CLIENT] },
    BillingPlanMeteringService,
    PlanLimitGuard,
    {
      provide: CatalogVariantService,
      useFactory: (prisma: PrismaClient, s3: S3UploadService, eventBus: DomainEventBus) => new CatalogVariantService(prisma, s3, eventBus),
      inject: [PRISMA_CLIENT, S3UploadService, DOMAIN_EVENT_BUS],
    },
    EmbedTokenService,
    EmbedAuthGuard,
    EmbedCheckoutGuardHelper,
    TenantStorefrontCatalogAdapter,
    DefaultCrossSellResolverAdapter,
    CatalogCacheService,
    { provide: CATALOG_CACHE, useExisting: CatalogCacheService },
    SearchStorefrontProductsUseCase,
    AddStorefrontItemUseCase,
    EmbeddingService,
    {
      provide: STOREFRONT_CATALOG_PORT,
      useExisting: TenantStorefrontCatalogAdapter,
    },
    {
      provide: CROSS_SELL_RESOLVER_PORT,
      useExisting: DefaultCrossSellResolverAdapter,
    },
    {
      provide: "ProductRepositoryPort",
      useFactory: (prisma: PrismaClient, graph: GraphRetrievalPort, sources: GraphCatalogSourcesPort) => new PrismaProductRepository(prisma, new GraphCatalogSearch(graph, sources)),
      inject: [PRISMA_CLIENT, GRAPH_RETRIEVAL, GRAPH_CATALOG_SOURCES],
    },
    {
      provide: "StockRepositoryPort",
      useFactory: (prisma: PrismaClient) => new PrismaStockRepository(prisma),
      inject: [PRISMA_CLIENT],
    },
    {
      provide: PRODUCT_PROMOTION_REPOSITORY,
      useFactory: (prisma: PrismaClient) => new PrismaProductPromotionRepository(prisma),
      inject: [PRISMA_CLIENT],
    },
    {
      provide: PRODUCT_CONTENT_REPOSITORY,
      useFactory: (prisma: PrismaClient) => new PrismaProductContentRepository(prisma),
      inject: [PRISMA_CLIENT],
    },
    {
      provide: PRODUCT_FAQ_REPOSITORY,
      useFactory: (prisma: PrismaClient) => new PrismaProductFaqRepository(prisma),
      inject: [PRISMA_CLIENT],
    },
    {
      provide: PRODUCT_TESTIMONIAL_REPOSITORY,
      useFactory: (prisma: PrismaClient) =>
        new PrismaProductTestimonialRepository(prisma),
      inject: [PRISMA_CLIENT],
    },
    {
      provide: PRODUCT_VIDEO_REPOSITORY,
      useFactory: (prisma: PrismaClient) => new PrismaProductVideoRepository(prisma),
      inject: [PRISMA_CLIENT],
    },
    GetProductContentUseCase,
    PublishProductContentUseCase,
    ModerateProductTestimonialUseCase,
    ModerateProductVideoUseCase,
    ProductContentMetricsService,
    ProductContentMetricsAdapter,
    PRODUCT_CONTENT_METRICS_ADAPTER,
    ProductContentCdnPurgeHandler,
    RevertProductContentUseCase,
    AddProductUseCase,
    SearchProductsUseCase,
    ListPublicStorefrontProductsUseCase,
    ReserveStockUseCase,
    ConfirmStockUseCase,
    GetProductUseCase,
    UpdateProductUseCase,
    DeleteProductUseCase,
    IndexProductEmbeddingUseCase,
    ListCategoriesUseCase,
    CreateCategoryUseCase,
    UpdateCategoryUseCase,
    DeleteCategoryUseCase,
    ReorderCategoriesUseCase,
    GenerateProductSeoUseCase,
    CatalogStockExpiryScheduler,
    StockExpiryWorker,
    PromotionExpiryScheduler,
    PromotionExpiryWorker,
    CreateProductPromotionUseCase,
    UpdateProductPromotionUseCase,
    ToggleProductPromotionUseCase,
    DeleteProductPromotionUseCase,
    UpsertProductAdvancedRulesUseCase,
    SubmitCustomerTestimonialUseCase,
    SubmitCustomerVideoUseCase,
    ListProductLayoutStatusUseCase,
    ListMerchantProductReviewsUseCase,
    // ── AI spreadsheet import (Growth+) ──────────────────────────────────
    S3UploadService,
    OpenAIChatAdapter,
    {
      provide: IMPORT_JOB_REPOSITORY,
      useFactory: (prisma: PrismaClient) => new PrismaImportJobRepository(prisma),
      inject: [PRISMA_CLIENT],
    },
    { provide: SPREADSHEET_PARSER, useClass: CsvXlsxParserAdapter },
    DeterministicColumnMapper,
    { provide: CHAT_COMPLETION_PORT, useClass: OpenAIChatAdapter },
    LlmColumnMapper,
    { provide: COLUMN_MAPPER, useClass: CompositeColumnMapper },
    ProcessSpreadsheetImportUseCase,
    SpreadsheetImportWorker,
    SpreadsheetImportScheduler,
    { provide: IMPORT_QUEUE, useExisting: SpreadsheetImportScheduler },
    EnqueueSpreadsheetImportUseCase,
    GetImportJobUseCase,
  ],
  exports: [
    GRAPH_CATALOG_SOURCES,
    SearchStorefrontProductsUseCase,
    AddStorefrontItemUseCase,
    AddProductUseCase,
    SearchProductsUseCase,
    ListPublicStorefrontProductsUseCase,
    ReserveStockUseCase,
    ConfirmStockUseCase,
    GetProductUseCase,
    UpdateProductUseCase,
    DeleteProductUseCase,
    IndexProductEmbeddingUseCase,
    ListCategoriesUseCase,
    CreateCategoryUseCase,
    UpdateCategoryUseCase,
    DeleteCategoryUseCase,
    ReorderCategoriesUseCase,
    CatalogCacheService,
    EmbeddingService,
    "ProductRepositoryPort",
    "StockRepositoryPort",
    PRODUCT_PROMOTION_REPOSITORY,
    PRODUCT_CONTENT_REPOSITORY,
    PRODUCT_FAQ_REPOSITORY,
    PRODUCT_TESTIMONIAL_REPOSITORY,
    PRODUCT_VIDEO_REPOSITORY,
    GetProductContentUseCase,
    PublishProductContentUseCase,
    ModerateProductTestimonialUseCase,
    ModerateProductVideoUseCase,
    RevertProductContentUseCase,
    SubmitCustomerTestimonialUseCase,
    SubmitCustomerVideoUseCase,
  ]
})
export class CatalogModule {}
