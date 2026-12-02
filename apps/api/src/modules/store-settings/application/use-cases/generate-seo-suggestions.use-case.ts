import { withAiAutomation } from "../../../../shared/ai-automation.js";
import { Injectable, Inject, Logger, BadRequestException, NotFoundException, Optional } from "@nestjs/common";
import { z } from "zod";
import { PrismaClient } from "@prisma/client";
import { PRISMA_CLIENT } from "../../../../shared/persistence/persistence.module.js";
import type { GenerateSeoSuggestionsRequest, GenerateSeoSuggestionsResponse } from "@zyon/shared-types";
import { generateReviewedDraft, STRUCTURED_DRAFT_COMPLETION } from "../../../../shared/llm/structured-draft.js";
import type { StructuredCompletion } from "../../../../shared/llm/semantic-review.js";

const SEO_SYSTEM_PROMPT = `You are an expert SEO copywriter for e-commerce stores. Generate compelling, conversion-oriented SEO metadata in Portuguese (Brazil).

You must return ONLY a valid JSON object (no markdown, no backticks) with this exact structure:
{
  "titles": ["title1", "title2", "title3"],
  "descriptions": ["desc1", "desc2", "desc3"],
  "keywords": ["kw1", "kw2", "kw3", "kw4", "kw5"]
}

Rules:
- Each title MUST be ≤70 characters
- Each description MUST be ≤160 characters
- Generate exactly 3 title options and 3 description options
- Generate 5 to 10 keywords
- All content in Portuguese (Brazil)
- Do NOT claim unauthorized discounts, free shipping, delivery guarantees, or stock guarantees
- Focus on brand value, uniqueness, trust signals, and call-to-action
- Include the store category naturally when relevant`;

const TONE_INSTRUCTIONS: Record<string, string> = {
  profissional: "Use a professional, corporate, trust-building tone. Formal language, authority signals.",
  casual: "Use a friendly, approachable, conversational tone. Warm language, relatable.",
  luxo: "Use a premium, exclusive, aspirational tone. Refined language, luxury signals.",
  "técnico": "Use a detailed, specification-focused, precision tone. Technical accuracy, expert signals.",
};

const title = z.string().trim().min(1).max(70);
const description = z.string().trim().min(1).max(160);
const storeSeoSchema = z.strictObject({ titles: z.tuple([title, title, title]), descriptions: z.tuple([description, description, description]),
  keywords: z.array(z.string().trim().min(1).max(80)).min(5).max(10) });

@Injectable()
export class GenerateSeoSuggestionsUseCase {
  private readonly logger = new Logger(GenerateSeoSuggestionsUseCase.name);
  constructor(@Inject(PRISMA_CLIENT) private readonly prisma: PrismaClient,
    @Optional() @Inject(STRUCTURED_DRAFT_COMPLETION) private readonly complete?: StructuredCompletion) {}

  async execute(merchantId: string, input: GenerateSeoSuggestionsRequest): Promise<GenerateSeoSuggestionsResponse> {
    return withAiAutomation({ merchantId, source: "store_seo", taskType: "store_seo", costCenter: "automation" }, async () => {
      if (!input.prompt || input.prompt.trim().length < 10) throw new BadRequestException("Prompt must be at least 10 characters");
      if (input.prompt.trim().length > 500) throw new BadRequestException("Prompt must be at most 500 characters");
      if (!Object.hasOwn(TONE_INSTRUCTIONS, input.tone)) throw new BadRequestException("Invalid SEO tone");
      const merchant = await this.prisma.merchant.findUnique({ where: { id: merchantId }, select: { id: true, name: true } });
      if (!merchant || merchant.id !== merchantId) throw new NotFoundException("merchant_not_found");
      const draft = await generateReviewedDraft({ merchantId, source: "store_seo", complete: this.complete,
        prompt: SEO_SYSTEM_PROMPT + "\n" + TONE_INSTRUCTIONS[input.tone], schema: storeSeoSchema,
        userRequest: JSON.stringify({ brief: input.prompt.trim(), tone: input.tone, storeCategory: input.storeCategory ?? null }),
        facts: [{ id: "current-store", source: "canonical_store_profile", entity: {}, value: { name: merchant.name } }],
      });
      if (draft) return draft;
      this.logger.warn("store_seo_draft_unavailable");
      return this.buildFallback(merchant.name);
    });
  }

  private buildFallback(storeName: string): GenerateSeoSuggestionsResponse {
    const name = storeName.trim().slice(0, 40) || "Loja";
    return storeSeoSchema.parse({
      titles: [`${name} | Loja online`, `${name} | Catálogo`, `${name} | Conheça a loja`],
      descriptions: ["Conheça as opções e as informações publicadas pela loja.",
        "Consulte os detalhes das opções no catálogo da loja.", "Veja as condições atuais do seu pedido antes de concluir."],
      keywords: ["loja online", "catálogo", "informações", "atendimento", "opções"],
    });
  }
}
