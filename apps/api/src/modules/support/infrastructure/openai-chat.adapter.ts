import { meteredAiFetch } from "../../../shared/ai-metering.js";
/**
 * SUPP-H2: OpenAI implementation of ChatCompletionPort.
 * Encapsulates HTTP client, env reads, and error handling.
 */
import { Injectable, Optional } from "@nestjs/common";
import { OpenRouterProvider } from "@zyon/conversation-engine";
import { HttpClientService } from "../../../shared/http/http-client.service.js";
import type { ChatCompletionPort, ChatMessage, StructuredChatRequest, StructuredChatResult } from "../domain/ports/chat-completion.port.js";

@Injectable()
export class OpenAIChatAdapter implements ChatCompletionPort {
  private readonly apiKey: string;
  private readonly model: string;
  private readonly baseUrl: string;

  constructor(@Optional() private readonly http?: HttpClientService,
    @Optional() private readonly rawFetch?: typeof fetch) {
    // Keep text support on the merchant platform's funded DeepSeek provider.
    // Retained OpenAI voice credentials must not select the text provider.
    if (process.env.DEEPSEEK_API_KEY) {
      this.apiKey = process.env.DEEPSEEK_API_KEY;
      this.model = process.env.DEEPSEEK_MODEL ?? "deepseek-chat";
      this.baseUrl = (process.env.DEEPSEEK_BASE_URL ?? "https://api.deepseek.com/v1").replace(/\/$/, "");
    } else if (process.env.OPENROUTER_API_KEY) {
      this.apiKey = process.env.OPENROUTER_API_KEY;
      this.model = process.env.OPENROUTER_MODEL ?? "deepseek/deepseek-chat";
      this.baseUrl = (process.env.OPENROUTER_BASE_URL ?? "https://openrouter.ai/api/v1").replace(/\/$/, "");
    } else if (process.env.OPENAI_API_KEY) {
      this.apiKey = process.env.OPENAI_API_KEY;
      this.model = process.env.OPENAI_MODEL ?? "gpt-4o-mini";
      this.baseUrl = (process.env.OPENAI_BASE_URL ?? "https://api.openai.com/v1").replace(/\/$/, "");
    } else {
      this.apiKey = "";
      this.model = "gpt-4o-mini";
      this.baseUrl = "https://api.openai.com/v1";
    }
  }

  get isConfigured(): boolean {
    return this.apiKey.length > 0;
  }

  async completeStructured(request: StructuredChatRequest): Promise<StructuredChatResult | null> {
    if (!this.apiKey) return null;
    try {
      // Preserve the configured endpoint/model. The raw metered transport keeps
      // cancellation through body consumption and has no HTTP wrapper retries.
      const provider = new OpenRouterProvider({ apiKey: this.apiKey, model: this.model, baseUrl: this.baseUrl,
        fetchFn: meteredAiFetch(request.purpose === "semantic_review" ? "semantic_review" : request.source ?? "buyer_support",
          this.rawFetch ?? globalThis.fetch) });
      return await provider.chat({ messages: request.messages, responseFormat: request.responseFormat,
        signal: request.signal, maxTokens: request.maxTokens, temperature: request.temperature });
    } catch { return null; }
  }

  async complete(messages: ChatMessage[]): Promise<string | null> {
    if (!this.apiKey) return null;

    try {
      const transport = meteredAiFetch("buyer_support", this.rawFetch ?? globalThis.fetch);
      const fetchFn = this.http?.toFetch(transport) ?? transport;
      const response = await fetchFn(`${this.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({
          model: this.model,
          messages,
          // 600 gives RAG-grounded answers room to include the full policy
          // (returns/shipping/payment) without truncation.
          max_tokens: 600,
          temperature: 0.4,
        }),
      });

      if (!response.ok) return null;

      const data = (await response.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      return data.choices?.[0]?.message?.content?.trim() ?? null;
    } catch {
      return null;
    }
  }
}
