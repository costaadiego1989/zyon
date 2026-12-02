/**
 * OpenRouter provider — OpenAI-compatible HTTP client.
 *
 * OpenRouter exposes the OpenAI Chat Completions schema at
 * https://openrouter.ai/api/v1, so we use a small fetch-based client rather than
 * pulling in the heavy @langchain/openai surface. This keeps the conversation-
 * engine package framework-free (per CLAUDE.md rules: packages must not import
 * NestJS or framework code).
 *
 * Default model: `anthropic/claude-sonnet-4`. Configurable per merchant.
 */

export type OpenRouterRole = "system" | "user" | "assistant" | "tool";

export interface OpenRouterChatMessage {
  role: OpenRouterRole;
  content: string;
  name?: string;
  tool_call_id?: string;
}

export interface OpenRouterToolDefinition {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface OpenRouterChatRequest {
  /** Transport cancellation only; never serialized into the provider body. */
  signal?: AbortSignal;
  responseFormat?: { type: "json_object" } | {
    type: "json_schema";
    json_schema: { name: string; strict: boolean; schema: Record<string, unknown> };
  };
  messages: OpenRouterChatMessage[];
  tools?: OpenRouterToolDefinition[];
  toolChoice?: "auto" | "none" | "required" | { type: "function"; function: { name: string } };
  maxTokens?: number;
  temperature?: number;
  stop?: string[];
  model?: string;
}

export interface OpenRouterToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export interface OpenRouterChatResult {
  content: string;
  finishReason?: string;
  refusal?: string;
  /** Local decoding failure. No candidate text or executable tools are exposed. */
  outputError?: "invalid_tool_calls" | "incomplete_tool_calls";
  toolCalls?: OpenRouterToolCall[];
  /** Internal provenance: normalized fallback zeros are not measured usage. */
  usageKnown?: boolean;
  usage: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
}

export interface OpenRouterProviderOptions {
  apiKey: string;
  baseUrl?: string;
  model?: string;
  fetchFn?: typeof fetch;
  defaultMaxTokens?: number;
}

const DEFAULT_BASE_URL = "https://openrouter.ai/api/v1";
const DEFAULT_MODEL = "anthropic/claude-sonnet-4";

function decodeToolCalls(value: unknown): OpenRouterToolCall[] {
  if (!Array.isArray(value)) throw new Error("invalid_tool_calls");
  const ids = new Set<string>();
  return value.map((call: unknown) => {
    if (!call || typeof call !== "object" || Array.isArray(call)) throw new Error("invalid_tool_calls");
    const raw = call as Record<string, unknown>;
    if (raw.type !== "function" || typeof raw.id !== "string" || !raw.id.trim() || ids.has(raw.id)) {
      throw new Error("invalid_tool_calls");
    }
    if (!raw.function || typeof raw.function !== "object" || Array.isArray(raw.function)) throw new Error("invalid_tool_calls");
    const fn = raw.function as Record<string, unknown>;
    if (typeof fn.name !== "string" || !fn.name.trim() || typeof fn.arguments !== "string") throw new Error("invalid_tool_calls");
    const args: unknown = JSON.parse(fn.arguments);
    if (!args || typeof args !== "object" || Array.isArray(args)) throw new Error("invalid_tool_calls");
    ids.add(raw.id);
    return { id: raw.id, name: fn.name, args: args as Record<string, unknown> };
  });
}

export class OpenRouterProvider {
  readonly apiKey: string;
  readonly baseUrl: string;
  readonly model: string;
  private readonly fetchFn: typeof fetch;
  private readonly defaultMaxTokens: number;

  constructor(opts: OpenRouterProviderOptions) {
    if (!opts.apiKey || typeof opts.apiKey !== "string") {
      throw new Error("openrouter_provider: apiKey is required");
    }
    this.apiKey = opts.apiKey;
    this.baseUrl = (opts.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
    this.model = opts.model ?? DEFAULT_MODEL;
    this.fetchFn = opts.fetchFn ?? globalThis.fetch;
    this.defaultMaxTokens = opts.defaultMaxTokens ?? 500;
  }

  getBaseUrl(): string {
    return this.baseUrl;
  }

  getModel(): string {
    return this.model;
  }

  isAvailable(): boolean {
    return Boolean(this.apiKey && this.apiKey.length > 0);
  }

  async chat(request: OpenRouterChatRequest): Promise<OpenRouterChatResult> {
    if (!this.isAvailable()) {
      throw new Error("openrouter_provider: not available (missing apiKey)");
    }

    const body: Record<string, unknown> = {
      model: request.model || this.model,
      messages: request.messages.map((m) => {
        const msg: Record<string, unknown> = {
          role: m.role,
          content: m.content
        };
        if (m.name) msg.name = m.name;
        if (m.tool_call_id) msg.tool_call_id = m.tool_call_id;
        // Preserve tool_calls on assistant messages (required for tool result flow)
        if ((m as any).tool_calls) msg.tool_calls = (m as any).tool_calls;
        return msg;
      }),
      max_tokens: request.maxTokens ?? this.defaultMaxTokens,
      temperature: request.temperature ?? 0.5,
      stream: false
    };

    if (request.tools && request.tools.length > 0) {
      body.tools = request.tools;
      body.tool_choice = request.toolChoice ?? "auto";
    }

    if (request.stop && request.stop.length > 0) {
      body.stop = request.stop;
    }

    if (request.responseFormat) body.response_format = request.responseFormat;

    const response = await this.fetchFn(`${this.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        "Content-Type": "application/json",
        "HTTP-Referer": "https://zyon.ai",
        "X-Title": "AACP Checkout"
      },
      body: JSON.stringify(body),
      ...(request.signal === undefined ? {} : { signal: request.signal }),
    });

    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new Error(`openrouter_http_${response.status}: ${text.slice(0, 200)}`);
    }

    const json = (await response.json()) as {
      choices?: Array<{
        finish_reason?: string;
        message?: {
          refusal?: string | null;
          content?: string | null;
          function_call?: unknown;
          tool_calls?: unknown;
        };
      }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
    };

    if (!json || typeof json !== 'object' || (json as any).error != null || !Array.isArray(json.choices) || json.choices.length > 1) {
      throw new Error('invalid_completion_envelope');
    }
    if (!json.choices.length) return {content:'',usageKnown:false,usage:{promptTokens:0,completionTokens:0,totalTokens:0}};
    const choice = json.choices[0];
    if (!choice?.message || typeof choice.message !== 'object' || Array.isArray(choice.message)
      || ((choice.message as any).role !== undefined && (choice.message as any).role !== 'assistant')) throw new Error('invalid_completion_message');
    const message = choice?.message ?? {};
    const usage = json.usage ?? {};
    const usageKnown = [usage.prompt_tokens, usage.completion_tokens, usage.total_tokens]
      .every(value => typeof value === "number" && Number.isSafeInteger(value) && value >= 0)
      && (usage.prompt_tokens ?? -1) + (usage.completion_tokens ?? -1) === usage.total_tokens;

    let toolCalls: OpenRouterToolCall[] | undefined;
    let outputError: OpenRouterChatResult["outputError"];
    if (message.tool_calls !== undefined) {
      try {
        // Decode the complete batch before exposing any call to a handler.
        toolCalls = decodeToolCalls(message.tool_calls);
        const hasRefusal = message.refusal !== undefined && message.refusal !== null && message.refusal !== "";
        const invalidFinish = choice?.finish_reason !== undefined && !["stop", "tool_calls"].includes(choice.finish_reason);
        if (toolCalls.length && (hasRefusal || invalidFinish)) {
          outputError = "incomplete_tool_calls";
        }
      } catch {
        outputError = "invalid_tool_calls";
      }
    }
    // The client never advertises legacy function calls. Do not let that
    // unsupported execution shape disappear beside otherwise valid JSON.
    if (message.function_call !== undefined && message.function_call !== null) outputError = "invalid_tool_calls";
    if (message.refusal != null && typeof message.refusal !== 'string') outputError ??= 'invalid_tool_calls';

    return {
      content: !outputError && typeof message.content === "string" ? message.content : "",
      ...(typeof choice?.finish_reason === "string" ? { finishReason: choice.finish_reason } : {}),
      ...(typeof message.refusal === "string" ? { refusal: message.refusal } : {}),
      ...(outputError ? { outputError } : {}),
      toolCalls: !outputError && toolCalls && toolCalls.length > 0 ? toolCalls : undefined,
      usageKnown,
      usage: {
        promptTokens: usage.prompt_tokens ?? 0,
        completionTokens: usage.completion_tokens ?? 0,
        totalTokens: usage.total_tokens ?? 0
      }
    };
  }
}
