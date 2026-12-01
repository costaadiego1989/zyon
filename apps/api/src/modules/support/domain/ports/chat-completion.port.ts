/**
 * SUPP-H2: ChatCompletionPort — abstracts LLM dependency behind a domain port.
 * Production: OpenAI adapter. Tests: test double.
 */
export const CHAT_COMPLETION_PORT = Symbol("CHAT_COMPLETION_PORT");

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ChatCompletionPort {
  complete(messages: ChatMessage[]): Promise<string | null>;
  completeStructured?(request: StructuredChatRequest): Promise<StructuredChatResult | null>;
}

/** Transport metadata is separate from the model's JSON application contract. */
export interface StructuredChatRequest {
  messages: ChatMessage[];
  responseFormat: { type: "json_object" };
  signal?: AbortSignal;
  maxTokens: number;
  temperature: number;
  purpose?: "generation" | "semantic_review";
  source?: "buyer_support" | "cart_recovery" | "post_sale" | "revenue_hypothesis" | "experiments";
}

export interface StructuredChatResult {
  content: string;
  finishReason?: string;
  refusal?: string;
  outputError?: string;
  toolCalls?: unknown[];
  usageKnown?: boolean;
  usage: { promptTokens: number; completionTokens: number; totalTokens: number };
}
