import { meteredAiFetch, withAiMetering } from "../../../../shared/ai-metering.js";
import { OpenRouterProvider } from "@zyon/conversation-engine";
import { generateStructuredText, reviewGeneratedText } from "../../../../shared/llm/semantic-review.js";
import type { StructuredCompletion } from "../../../../shared/llm/semantic-review.js";
import { categoryFor } from "../../../whatsapp-templates/domain/catalog/template-catalog.js";
import { Injectable, Logger, Inject, Optional } from "@nestjs/common";
import { BadRequestException } from "@nestjs/common";
import { POST_SALE_TEMPLATE_REPOSITORY, type PostSaleTemplateRepositoryPort } from "../../domain/ports/post-sale-template-repository.port.js";
import { salesDefaults } from "../../../whatsapp-templates/domain/sales-template-content.js";
import { resolveTemplateEmailBody } from "../../../whatsapp-templates/domain/email-template-copy.js";

export interface GenerateMessageInput {
  type: "follow_up" | "review_request" | "nps" | "cross_sell" | "win_back" | "loyalty" | "reorder";
  channel?: "email" | "whatsapp";
  buyerName: string;
  productName: string;
  merchantId: string;
  buyerId: string;
  storeName?: string;
  /** Coupon code to surface in the message (loyalty / win-back / promo). */
  couponCode?: string;
  /** Discount percent tied to the coupon, for copy like "10% OFF". */
  discountPercent?: number;
  /** Whether the coupon also grants free shipping (win-back tiers). */
  freeShipping?: boolean;
  /** ISO expiry to render a "válido até" line. */
  expiresAt?: string;
  /** CTA link (store, reorder, product). Falls back to storeUrl. */
  link?: string;
  /** Base storefront URL for building default links. */
  storeUrl?: string;
}

@Injectable()
export class PostSaleAiCopywriterService {
  private readonly logger = new Logger(PostSaleAiCopywriterService.name);

  constructor(
    @Optional() @Inject(POST_SALE_TEMPLATE_REPOSITORY)
    private readonly templateRepo?: PostSaleTemplateRepositoryPort,
    @Optional() private readonly rawFetch?: typeof fetch,
  ) {}

  async generate(input: GenerateMessageInput): Promise<string> {
    const channel = input.channel ?? "whatsapp";

    // Try merchant custom template first
    if (this.templateRepo) {
      try {
        const customTemplate = await this.templateRepo.findByMerchantAndType(input.merchantId, input.type, channel);
        if (customTemplate?.isActive) {
          return this.interpolateTemplate(channel === "email" ? resolveTemplateEmailBody(input.type, customTemplate.body) : customTemplate.body, input);
        }
      } catch (err) {
        this.logger.warn(`Failed to fetch merchant template: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    // Use rich platform default
    const template = this.getDefaultTemplate(input.type, channel);
    return this.interpolateTemplate(template, input);
  }

  private interpolateTemplate(template: string, input: GenerateMessageInput): string {
    const link = input.link || input.storeUrl || "";
    const couponBlock = this.buildCouponBlock(input);

    let out = template
      .replace(/\{\{buyerName\}\}/g, input.buyerName)
      .replace(/\{\{productName\}\}/g, input.productName)
      .replace(/\{\{storeName\}\}/g, input.storeName || "loja")
      .replace(/\{\{coupon\}\}/g, input.couponCode || "")
      .replace(/\{\{discount\}\}/g, input.discountPercent ? `${input.discountPercent}%` : "")
      .replace(/\{\{couponBlock\}\}/g, couponBlock)
      // {{link}} now resolves to a real URL when known; empty string otherwise
      // (no more dead "#" that looked like a broken link).
      .replace(/\{\{link\}\}/g, link);

    // Collapse artifacts left by empty placeholders: 3+ newlines → 2,
    // trailing "Confira: " / "Dá uma olhada: " with nothing after, etc.
    out = out
      .replace(/[ \t]*(Confira|Dá uma olhada|Reponha aqui com facilidade|Confira as novidades)\s*:\s*(?=\n|$)/gi, "")
      .replace(/\n{3,}/g, "\n\n")
      .trim();

    return out;
  }

  /**
   * Build the coupon call-to-action block. Empty when there is no coupon, so
   * templates that reference {{couponBlock}} degrade cleanly to no dangling
   * text. Keeps the buyer from ever seeing a promised-but-missing benefit.
   */
  private buildCouponBlock(input: GenerateMessageInput): string {
    if (!input.couponCode) return "";
    const parts: string[] = [];
    const discount = input.discountPercent ? `${input.discountPercent}% OFF` : "um desconto especial";
    const shipping = input.freeShipping ? " + frete grátis" : "";
    parts.push(`🎟️ Use o cupom *${input.couponCode}* e ganhe ${discount}${shipping}.`);
    if (input.expiresAt) {
      const d = new Date(input.expiresAt);
      if (!Number.isNaN(d.getTime())) {
        parts.push(`Válido até ${d.toLocaleDateString("pt-BR")}.`);
      }
    }
    const link = input.link || input.storeUrl;
    if (link) parts.push(`Aproveite aqui: ${link}`);
    return parts.join("\n");
  }

  private getDefaultTemplate(type: GenerateMessageInput["type"], channel: "email" | "whatsapp" = "whatsapp"): string {
    return salesDefaults(type)[channel].body;
  }

  /**
   * Use the catalog category consistently for campaign submission.
   */
  metaCategoryFor(type: GenerateMessageInput["type"]): "UTILITY" | "MARKETING" {
    // This service only handles post-sale messages, never authentication codes.
    return categoryFor(type) === "MARKETING" ? "MARKETING" : "UTILITY";
  }

  /**
   * Build a Meta/Twilio template (positional {{1}} body) from a semantic body.
   *
   * Meta approval requires positional variables, not named ones. We convert our
   * named placeholders ({{buyerName}} …) to positional ({{1}} …) and return the
   * position→name map plus sample values for the approval request.
   *
   * `{{couponBlock}}` is flattened to a single positional variable so the
   * coupon still renders; when a campaign has no coupon, the variable is simply
   * absent from the map.
   */
  buildMetaTemplate(input: {
    type: GenerateMessageInput["type"];
    storeName?: string;
    freeformBody?: string;
  }): {
    metaBody: string;
    variableMap: Record<string, string>;
    sampleVariables: Record<string, string>;
    category: "UTILITY" | "MARKETING";
    language: string;
  } {
    // Start from the provided freeform body or the platform default, but strip
    // the emoji-only artifacts Meta tends to reject in UTILITY templates.
    const source = (input.freeformBody?.trim() || this.getDefaultTemplate(input.type)).replace(
      /\{\{storeName\}\}/g,
      input.storeName || "loja"
    );

    // Semantic placeholder → sample value. Order defines positional index.
    const orderedVars: Array<{ name: string; token: RegExp; sample: string }> = [
      { name: "buyerName", token: /\{\{buyerName\}\}/g, sample: "Ana" },
      { name: "productName", token: /\{\{productName\}\}/g, sample: "seu pedido" },
      { name: "couponBlock", token: /\{\{couponBlock\}\}/g, sample: "cupom LOJA10 (10% OFF)" },
      { name: "coupon", token: /\{\{coupon\}\}/g, sample: "LOJA10" },
      { name: "discount", token: /\{\{discount\}\}/g, sample: "10%" },
      { name: "link", token: /\{\{link\}\}/g, sample: "https://loja.exemplo/promo" },
    ];

    const variableMap: Record<string, string> = {};
    const sampleVariables: Record<string, string> = {};
    let metaBody = source;
    let position = 0;

    for (const v of orderedVars) {
      if (!v.token.test(metaBody)) continue;
      position += 1;
      const posStr = String(position);
      variableMap[posStr] = v.name;
      sampleVariables[posStr] = v.sample;
      metaBody = metaBody.replace(v.token, `{{${posStr}}}`);
    }

    // Collapse whitespace artifacts and trim.
    metaBody = metaBody.replace(/\n{3,}/g, "\n\n").trim();

    return {
      metaBody,
      variableMap,
      sampleVariables,
      category: this.metaCategoryFor(input.type),
      language: "pt_BR",
    };
  }

  async generateWithAi(
    prompt: string,
    context?: { merchantId?: string; type: string; channel: string; storeName: string },
  ): Promise<string> {
    if (!context?.merchantId) throw new BadRequestException("ai_generation_failed");
    const providers = [
      {
        baseUrl: process.env.LOCAL_LLM_BASE_URL || "http://localhost:11434/v1",
        apiKey: process.env.LOCAL_LLM_API_KEY || "ollama",
        model: process.env.LOCAL_LLM_MODEL || "llama3.2",
      },
      {
        baseUrl: process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com/v1",
        apiKey: process.env.DEEPSEEK_API_KEY || "",
        model: process.env.DEEPSEEK_MODEL || "deepseek-chat",
      },
    ];

    return withAiMetering({ merchantId: context.merchantId, source: "post_sale_copy" }, async () => {
      for (const config of providers) {
        if (!config.apiKey) continue;
        const provider = new OpenRouterProvider({ ...config, fetchFn: meteredAiFetch("post_sale_copy", this.rawFetch ?? globalThis.fetch) });
        const complete: StructuredCompletion = request => provider.chat({ messages: request.messages, responseFormat: request.responseFormat,
          signal: request.signal, maxTokens: request.maxTokens, temperature: request.temperature });
        const candidate = await generateStructuredText(complete, [{ role: "system", content: JSON.stringify({ id: "post-sale.draft", version: 1,
          task: "Crie um rascunho em pt-BR. Preserve os placeholders do cenário. Não invente benefícios nem peça segredos." }) },
          { role: "user", content: prompt }], { source: "post_sale", maxTokens: 600 });
        // Provider selection may fall through only before a candidate exists.
        // A failed review never triggers another generation or provider.
        if (!candidate) continue;
        const sessionId = "post-sale-template-draft";
        const policy = { draftOnly: true, authorizedBenefits: [], noSending: true, noPersonalData: true,
          couponArea: "{{couponBlock}}", type: context.type, channel: context.channel };
        const review = await reviewGeneratedText(complete, { schemaVersion: 1, scope: "post_sale", kind: "template",
          merchantId: context.merchantId, sessionId, contextVersion: "post-sale-draft-v1", candidate, userRequest: prompt,
          policy, facts: [{ id: "draft-policy", source: "backend_template_policy", merchantId: context.merchantId, sessionId, entity: {},
            value: { ...policy, storeName: context.storeName, reference: salesDefaults(context.type)[context.channel === "email" ? "email" : "whatsapp"].body } }] });
        if (review.allowed) return candidate;
        break;
      }
      throw new BadRequestException("ai_generation_failed");
    });
  }
}
