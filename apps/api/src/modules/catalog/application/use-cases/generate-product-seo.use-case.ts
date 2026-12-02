import { withAiAutomation } from "../../../../shared/ai-automation.js";
import { Injectable, Inject, NotFoundException, BadRequestException, Optional } from "@nestjs/common";
import { z } from "zod";
import { ProductRepositoryPort } from "../../domain/ports/product-repository.port.js";
import { BillingPlanMeteringService } from "../../../payment/domain/billing-plan-guard.js";
import { generateReviewedDraft, STRUCTURED_DRAFT_COMPLETION } from "../../../../shared/llm/structured-draft.js";
import type { StructuredCompletion } from "../../../../shared/llm/semantic-review.js";

export interface GenerateProductSeoInput {
  merchantId: string;
  productId: string;
  tone?: "profissional" | "casual" | "luxo" | "técnico";
}

export interface GenerateProductSeoOutput {
  seoTitle: string;
  metaDescription: string;
  slug: string;
  ogTitle: string;
  ogDescription: string;
  keywords: string[];
}

const productSeoSchema = z.strictObject({
  seoTitle: z.string().trim().min(1).max(60), metaDescription: z.string().trim().min(1).max(160),
  // This regex is the technical URL-segment grammar, never a semantic grader.
  slug: z.string().min(1).max(80).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  ogTitle: z.string().trim().min(1).max(95), ogDescription: z.string().trim().min(1).max(200),
  keywords: z.array(z.string().trim().min(1).max(80)).min(5).max(10),
});

@Injectable()
export class GenerateProductSeoUseCase {
  constructor(
    @Inject("ProductRepositoryPort") private readonly productRepo: ProductRepositoryPort,
    @Optional() private readonly billing?: BillingPlanMeteringService,
    @Optional() @Inject(STRUCTURED_DRAFT_COMPLETION) private readonly complete?: StructuredCompletion,
  ) {}

  async execute(input: GenerateProductSeoInput): Promise<GenerateProductSeoOutput> {
    return withAiAutomation({ merchantId: input.merchantId, source: "product_seo", taskType: "product_seo", costCenter: "automation" }, async () => {
      await this.billing?.assertAllowed(input.merchantId, { kind: "feature", key: "advancedAi" });
      const product = await this.productRepo.findById(input.merchantId, input.productId);
      if (!product || product.id !== input.productId || product.merchantId !== input.merchantId) throw new NotFoundException("product_not_found");
      const draft = await generateReviewedDraft({ merchantId: input.merchantId, source: "product_seo", complete: this.complete,
        schema: productSeoSchema, maxTokens: 800,
        prompt: "Generate product SEO metadata in Portuguese (Brazil) from the current quoted product only. Preserve the requested tone. Use the required JSON field lengths and 5 to 10 relevant keywords. Do not invent product attributes, commercial benefits or guarantees.",
        userRequest: JSON.stringify({ task: "product_seo", productId: product.id, tone: input.tone ?? "profissional" }),
        facts: [{ id: "current-product", source: "canonical_product", entity: { productId: product.id },
          value: { name: product.name, description: product.description ?? null } }],
      });
      if (!draft) throw new BadRequestException("ai_generation_failed");
      return draft;
    });
  }
}
