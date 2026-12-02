import type { AgentContext, AuthorizedOffer, Cart, ChatStage, ChatTurn, MerchantRules, ShippingQuote } from "@zyon/shared-types";
import { generatedTextSchema, generatedTextJsonSchema, semanticReviewInputSchema, type SemanticReviewInput } from "@zyon/contracts";
import { prepareGeneratedTextReview, isReviewedGeneratedText, matchesGeneratedTextReview,
  type GeneratedTextReviewBinding, type GeneratedTextReviewer } from "./generated-text-review.js";
export { prepareGeneratedTextReview, isReviewedGeneratedText, matchesGeneratedTextReview };
export type { GeneratedTextReviewBinding, GeneratedTextReviewer };

export type Objection = "shipping_cost" | "price" | "trust" | "payment" | "unknown";

import { extractSuggestedSkus, stripSuggestMarker } from "./cross-sell-extraction.js";
export { extractSuggestedSkus, stripSuggestMarker };

// LangGraph exports
export { OpenRouterProvider, LangGraphChatAgent } from "./langgraph/index.js";
export type {
  OpenRouterProviderOptions,
  OpenRouterChatMessage,
  OpenRouterChatRequest,
  OpenRouterChatResult,
  ChatAgentDeps,
  ChatAgentInput,
  ChatAgentResult,
  AgentState,
  SafetyValidator,
  ChatAgentCallbacks,
  ToolDefinition,
  ToolResult,
  ToolContext,
  ToolHandlers,
  ExecutableTool
} from "./langgraph/index.js";
export { buildChatTools, buildExecutableTools } from "./langgraph/index.js";
export {
  validateAssistantMessage,
  isSafeGeneratedMessage as isSafeGeneratedMessageV2
} from "./langgraph/index.js";
export type { ValidationResult, SafetyValidatorOptions } from "./langgraph/index.js";
export { CostTracker, estimateTokens, PRICING } from "./langgraph/index.js";
export type { CostTrackerOptions, CostTrackerSnapshot } from "./langgraph/index.js";
export { ContextManager, DEFAULT_CONTEXT_WINDOW } from "./langgraph/index.js";
export type { ContextMessage, ContextManagerOptions } from "./langgraph/index.js";

// Config Context Embedding exports
export {
  ConfigDocumentBuilder,
  EmbeddingService,
  ConfigRegenerationHandler,
  injectConfigDocument,
  InMemoryConfigEmbeddingRepository,
  CONFIG_EMBEDDING_REPOSITORY
} from "./config-context/index.js";
export type {
  MerchantConfigDocument,
  EmbeddingResult,
  EmbeddingServicePort,
  EmbeddingServiceOptions,
  ConfigEventType,
  ConfigRegenerationHandlerDeps,
  ConfigDocumentBuilderPort,
  ConfigEmbeddingRepository,
  MerchantConfigEmbeddingRecord,
  ConfigSources
} from "./config-context/index.js";

export interface ConversationInput {
  userMessage: string;
  brandVoice: MerchantRules["brandVoice"];
  authorizedOffer?: AuthorizedOffer;
  agentContext?: AgentContext;
  provider?: "openai_responses" | "openai_chat";
  apiKey?: string;
  baseUrl?: string;
  openAiApiKey?: string;
  model?: string;
  failOnProviderError?: boolean;
  merchantName?: string;
  cart?: Cart;
  history?: ChatTurn[];
  stage?: ChatStage;
  missingFields?: string[];
  deliverySummary?: string;
  shippingOptions?: ShippingQuote[];
  shippingPolicy?: {
    allowFreeShipping?: boolean;
    allowShippingDiscount?: boolean;
    freeShippingMinCartValue?: number;
    maxPartialShippingDiscount?: number;
  };
  merchantRules?: string[];
  fetchFn?: typeof fetch;
  /** Trusted application composition. Missing review disables model generation. */
  review?: { context: Omit<SemanticReviewInput, "candidate">; complete: GeneratedTextReviewer; timeoutMs?: number };
}

export interface ConversationOutput {
  message: string;
  objection: Objection;
  suggested_skus?: string[];
}
const nativeReplies = new WeakMap<ConversationOutput, string>();
export function isDeterministicReply(result: ConversationOutput): boolean {
  return nativeReplies.get(result) === JSON.stringify(result);
}

export function generateDeterministicReply(input: ConversationInput): ConversationOutput {
  const objection = classifyObjection(input.userMessage);
  const result = fallbackReply(
    objection,
    input.authorizedOffer,
    input.stage,
    input.missingFields,
    input.deliverySummary,
    input.shippingOptions
  );
  nativeReplies.set(result, JSON.stringify(result));
  return result;
}

export async function generateSalesReply(input: ConversationInput): Promise<ConversationOutput> {
  const objection = classifyObjection(input.userMessage);
  const apiKey = input.apiKey ?? input.openAiApiKey;
  const capturedOffer = JSON.stringify(input.authorizedOffer ?? null);
  const capturedIdentity = input.review ? { merchantId: input.review.context?.merchantId, sessionId: input.review.context?.sessionId } : undefined;
  const offerScopeMatches = () => capturedOffer === JSON.stringify(input.authorizedOffer ?? null)
    && (!input.authorizedOffer || !capturedIdentity
      || (input.authorizedOffer.merchantId === capturedIdentity.merchantId && input.authorizedOffer.sessionId === capturedIdentity.sessionId));
  const fb = () =>
    fallbackReply(
      objection,
      offerScopeMatches() ? input.authorizedOffer : undefined,
      input.stage,
      input.missingFields,
      input.deliverySummary,
      input.shippingOptions
    );
  if (!apiKey || !input.review?.complete || !offerScopeMatches()) return fb();

  try {
    const context = structuredClone(input.review.context);
    if (!semanticReviewInputSchema.safeParse({ ...context, candidate: "pending" }).success
      || context.scope !== "checkout" || context.kind !== "reply") return fb();
    const timeout = input.review.timeoutMs ?? 15_000;
    if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 15_000) return fb();
    const signal = AbortSignal.timeout(timeout);
    const current = JSON.stringify(legacyReviewContext(input, context));
    if (new TextEncoder().encode(current).length > 60_000) return fb();
    const rawText = await beforeDeadline(
      input.provider === "openai_chat"
        ? generateChatCompletion(input, apiKey, objection, signal)
        : generateOpenAiResponse(input, apiKey, objection, signal), signal);
    const suggested_skus = extractSuggestedSkus(rawText);
    const message = stripSuggestMarker(rawText).trim();
    if (!message || current !== JSON.stringify(legacyReviewContext(input, input.review.context))) return fb();
    const reviewed = await prepareGeneratedTextReview({ ...legacyReviewContext(input, context), candidate: message }, input.review.complete, signal);
    if (!reviewed || !isSafeGeneratedMessage(message, input.authorizedOffer, reviewed)
      || current !== JSON.stringify(legacyReviewContext(input, input.review.context))) return fb();
    return {
      objection,
      message,
      ...(suggested_skus.length > 0 ? { suggested_skus } : {})
    };
  } catch (error) {
    if (input.failOnProviderError) throw error;
    return fb();
  }
}

function legacyReviewContext(input: ConversationInput, context: Omit<SemanticReviewInput, "candidate">) {
  return { ...context, userRequest: input.userMessage,
    policy: { ...context.policy, authority: "backend_only", authorizedOffer: JSON.parse(JSON.stringify(input.authorizedOffer ?? null)),
      generationContext: JSON.parse(JSON.stringify({ cart: input.cart, agentContext: input.agentContext, stage: input.stage,
        missingFields: input.missingFields, deliverySummary: input.deliverySummary, shippingOptions: input.shippingOptions,
        shippingPolicy: input.shippingPolicy, merchantRules: input.merchantRules, history: input.history,
        brandVoice: input.brandVoice, merchantName: input.merchantName })) } };
}

const generatedProtocol = `Retorne somente JSON conforme este contrato: ${JSON.stringify(generatedTextJsonSchema)}. Sem ferramentas, markdown ou campos extras.`;
async function beforeDeadline<T>(pending: Promise<T>, signal: AbortSignal): Promise<T> {
  let onAbort!: () => void;
  const interrupted = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(new Error("ai_deadline"));
    if (signal.aborted) onAbort(); else signal.addEventListener("abort", onAbort, { once: true });
  });
  try { return await Promise.race([pending, interrupted]); }
  finally { signal.removeEventListener("abort", onAbort); }
}
function generatedMessage(content: unknown): string {
  if (typeof content !== "string" || content.length > 32_000) throw new Error("ai_output_contract_invalid");
  const parsed = generatedTextSchema.safeParse(JSON.parse(content));
  if (!parsed.success) throw new Error("ai_output_contract_invalid");
  return parsed.data.message;
}
function measuredUsage(usage: any, inputKey: string, outputKey: string) {
  return usage && [usage[inputKey], usage[outputKey], usage.total_tokens].every(value => Number.isSafeInteger(value) && value >= 0)
    && usage[inputKey] + usage[outputKey] === usage.total_tokens && usage[outputKey] <= 700 && usage[inputKey] <= 64_512;
}
function generationBody(value: unknown): string {
  const serialized = JSON.stringify(value);
  if (new TextEncoder().encode(serialized).length > 64_000) throw new Error("ai_input_limit");
  return serialized;
}
async function boundedProviderJson(response: Response): Promise<any> {
  const reader = response.body?.getReader(); if (!reader) throw new Error("ai_empty_body");
  const chunks: Uint8Array[] = []; let size = 0;
  try { while (true) { const chunk = await reader.read(); if (chunk.done) break;
    size += chunk.value.byteLength; if (size > 64_000) throw new Error("ai_body_limit"); chunks.push(chunk.value); }
    const bytes = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return JSON.parse(new TextDecoder().decode(bytes));
  } finally { try { await reader.cancel(); } catch {} reader.releaseLock(); }
}

async function generateOpenAiResponse(input: ConversationInput, apiKey: string, objection: Objection, signal: AbortSignal): Promise<string> {
  const fetchFn = input.fetchFn ?? globalThis.fetch;
  const response = await fetchFn(`${input.baseUrl ?? "https://api.openai.com/v1"}/responses`, {
    method: "POST",
    signal,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json"
    },
    body: generationBody({
      model: input.model ?? "gpt-5-mini",
      instructions: `${systemPrompt(input, objection)}\n${generatedProtocol}`,
      input: buildResponsesInput(input), max_output_tokens: 700, store: false,
      text: { format: { type: "json_schema", name: "generated_text", strict: true, schema: generatedTextJsonSchema } }
    })
  });

  if (!response.ok) throw new Error(`ai_provider_http_${response.status}`);
  const json = await boundedProviderJson(response);
  if (json.status !== "completed" || json.incomplete_details || json.error || !measuredUsage(json.usage, "input_tokens", "output_tokens")
    || !Array.isArray(json.output) || json.output.length !== 1) throw new Error("ai_output_contract_invalid");
  const output = json.output[0];
  if (output.type !== "message" || output.status !== "completed" || !Array.isArray(output.content) || output.content.length !== 1
    || output.content[0].type !== "output_text") throw new Error("ai_output_contract_invalid");
  return generatedMessage(output.content[0].text);
}

async function generateChatCompletion(input: ConversationInput, apiKey: string, objection: Objection, signal: AbortSignal): Promise<string> {
  const fetchFn = input.fetchFn ?? globalThis.fetch;
  const messages = buildChatMessages(input, objection);
  const response = await fetchFn(`${input.baseUrl ?? "https://api.deepseek.com/v1"}/chat/completions`, {
    method: "POST",
    signal,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json"
    },
    body: generationBody({
      model: input.model ?? "deepseek-chat",
      messages,
      max_tokens: 700,
      temperature: 0.5,
      stream: false,
      response_format: { type: "json_object" }
    })
  });

  if (!response.ok) throw new Error(`ai_provider_http_${response.status}`);
  const json = await boundedProviderJson(response), choice = json.choices?.[0], message = choice?.message;
  if (!Array.isArray(json.choices) || json.choices.length !== 1 || choice.finish_reason !== "stop" || !message || message.refusal
    || message.tool_calls?.length || message.function_call || !measuredUsage(json.usage, "prompt_tokens", "completion_tokens")) throw new Error("ai_output_contract_invalid");
  return generatedMessage(message.content);
}

function buildChatMessages(input: ConversationInput, objection: Objection): Array<{ role: "system" | "user" | "assistant"; content: string }> {
  const history = (input.history ?? []).slice(-12).map((turn) => ({
    role: (turn.role === "buyer" ? "user" : "assistant") as "user" | "assistant",
    content: turn.text
  }));
  return [
    { role: "system", content: `${systemPrompt(input, objection)}\n${generatedProtocol}` },
    ...history,
    { role: "user", content: input.userMessage }
  ];
}

function buildResponsesInput(input: ConversationInput): string {
  const history = (input.history ?? [])
    .slice(-12)
    .map((t) => `${t.role === "buyer" ? "Buyer" : "Agent"}: ${t.text}`)
    .join("\n");
  return [history, `Buyer: ${input.userMessage}`].filter(Boolean).join("\n");
}

function systemPrompt(input: ConversationInput, objection: Objection): string {
  const agent = input.agentContext?.agent ?? { agentName: "Assistente", persona: "ajudante", language: "pt-BR", tone: "consultative" as const };
  // Prefer agent.tone (from agent_rules.identity) over brandVoice (merchant_rules)
  const voiceDirective = agent.tone ?? input.brandVoice ?? "consultativa";
  const lines = [
    `Você é ${agent.agentName}, persona: ${agent.persona}, atuando para ${input.merchantName || "nossa loja"}.`,
    `Voz da marca: ${voiceDirective}`,
    `Idioma: ${agent.language}`,
    "Seja breve, direto e focado no checkout. Não perca tempo com conversas fiadas.",
    "NUNCA use formatação markdown (como asteriscos ** para negrito ou itálico) em suas respostas. Use texto puro.",
    "Não repita a saudação se a conversa já começou.",
    `Objeção detectada: ${objection}.`
  ];
  if (input.stage) {
    lines.push(stageInstructions(input.stage, input.missingFields ?? []));
  }
  if (input.deliverySummary) {
    lines.push(`Contexto de entrega já conhecido (use como referência, não repita tudo): ${input.deliverySummary}`);
  }
  if (input.shippingOptions?.length && input.stage === "shipping" && input.missingFields?.[0] === "frete") {
    const opts = input.shippingOptions
      .map((o) => `${o.method ?? o.carrier ?? "Frete"}: R$${o.customerPrice.toFixed(2)} (${o.deliveryDays ?? "?"} dias úteis)`)
      .join(" | ");
    lines.push(`Opções de frete disponíveis — apresente estas opções ao comprador e aguarde a escolha: ${opts}`);
  }
  if (input.cart) lines.push(`Carrinho: ${cartSummary(input.cart)}.`);
  if (input.authorizedOffer) {
    lines.push(
      `Oferta autorizada: ${JSON.stringify({
        approved: input.authorizedOffer.approved,
        type: input.authorizedOffer.type,
        value: input.authorizedOffer.value,
        reason: input.authorizedOffer.reason
      })}. NUNCA mencione termos comerciais além desta oferta.`
    );
  } else {
    lines.push("Nenhuma oferta foi autorizada; nunca invente descontos.");
  }
  if (input.agentContext) {
    lines.push(`Identidade do agente e guardrails: ${JSON.stringify(input.agentContext)}`);
    const ph = input.agentContext.purchase_history;
    if (ph && ph.known_buyer) {
      lines.push(
        "CROSS-SELL: Cliente recorrente. Use purchase_history (top_categories, recent_skus, discount_sensitivity) " +
        "para sugerir produtos complementares. Adapte tom: LOW=exclusividade, MEDIUM=custo-benefício, HIGH=promoções futuras. " +
        "NUNCA revele dados privados."
      );
    }
    const intent = input.agentContext.intent;
    if (intent) {
      lines.push(
        `PERSONALIZAÇÃO POR INTENT: Comprador classificado como "${intent.primary_intent}", ` +
        `urgência "${intent.urgency}", faixa "${intent.budget_tier}". ` +
        `Pain points: ${intent.pain_points?.join(", ") || "nenhum"}. ` +
        `Adapte tom: price_sensitive=destaque economia/custo-benefício; ` +
        `ready_to_buy=direto/confiante/feche rápido; ` +
        `browsing=informativo/sem pressão; ` +
        `quality_seeker=destaque qualidade/garantia; ` +
        `speed_focused=urgência/entrega rápida. ` +
        `Para urgência high, seja conciso e orientado à ação. ` +
        `Para urgência low, seja informativo e paciente. ` +
        `NUNCA revele a classificação ao comprador. NUNCA invente ofertas baseado no intent.`
      );
    }
  }
  if (input.shippingPolicy) {
    const sp = input.shippingPolicy;
    const shippingRules: string[] = [];
    if (!sp.allowFreeShipping) shippingRules.push("NÃO ofereça frete grátis — merchant não permite.");
    else if (sp.freeShippingMinCartValue) shippingRules.push(`Frete grátis SOMENTE se carrinho >= R$${sp.freeShippingMinCartValue}.`);
    if (!sp.allowShippingDiscount) shippingRules.push("NÃO ofereça desconto no frete.");
    else if (sp.maxPartialShippingDiscount) shippingRules.push(`Desconto máximo no frete: ${sp.maxPartialShippingDiscount}%.`);
    if (shippingRules.length) lines.push("Política de frete do merchant: " + shippingRules.join(" "));
  }
  if (input.merchantRules?.length) {
    lines.push("");
    lines.push("REGRAS COMERCIAIS DO MERCHANT (siga durante o checkout — primeira que encaixar é a que vale):");
    input.merchantRules.forEach((r, i) => lines.push(`${i + 1}. ${r}`));
  }
  lines.push(
    "Regras rígidas: " +
    "(1) Nunca prometa frete grátis, prazo, estoque ou status de pagamento que não estejam na oferta autorizada. " +
    "(2) Quando sugerir um produto, OBRIGATORIAMENTE termine a mensagem com o marcador [SUGGEST:sku1,sku2] contendo os SKUs recomendados. " +
    "Se não souber o SKU exato, use o padrão da loja: lux_cinto_01, tech_hub_01, fash_tenis_01, etc. " +
    "Exemplo correto: 'O cinto reversível combina perfeitamente. [SUGGEST:lux_cinto_01]' " +
    "Esse marcador é INVISÍVEL para o comprador — ele gera cards de produto clicáveis automaticamente."
  );
  return lines.join("\n");
}

function stageInstructions(stage: ChatStage, missingFields: string[]): string {
  if (stage === "data_collection") {
    const next = missingFields[0] ?? "";
    if (next === "código de verificação") {
      return [
        "ETAPA: Verificação OTP.",
        "Diga que enviou um código de verificação de 6 dígitos para o e-mail e peça para ele digitar.",
        "Não fale mais nada além disso. Apenas peça o código."
      ].join("\n");
    }
    if (next === "código de verificação do celular") {
      return [
        "ETAPA: Verificação OTP de Celular.",
        "Diga que enviou um código de verificação por SMS para o telefone dele e peça para ele digitar.",
        "Não fale mais nada além disso. Apenas peça o código."
      ].join("\n");
    }
    const nextField = missingFields[0] ?? "email";
    return [
      `ETAPA: cadastro do comprador.`,
      `CAMPOS FALTANDO (em ordem): ${missingFields.join(", ") || "nenhum"}.`,
      `REGRA: peça apenas o PRÓXIMO campo da lista (\"${nextField}\") em uma única frase.`,
      "Se o comprador levantar uma objeção, responda em uma frase e retome a coleta na frase seguinte.",
      "Nunca peça vários campos na mesma mensagem.",
      "PROIBIDO nesta etapa: mencionar cupom, desconto, negociação de preço ou frete detalhado — isso vem depois do cadastro."
    ].join("\n");
  }
  if (stage === "shipping") {
    const next = missingFields[0] ?? "CEP";
    if (next === "confirmar endereço") {
      return [
        "ETAPA: confirmar endereço.",
        "Apresente o endereço localizado (Rua, Cidade, UF) e peça para o comprador confirmar se está correto com 'Sim' ou 'Não'.",
        "Você DEVE sugerir os botões de resposta rápida Sim/Não."
      ].join("\n");
    }
    if (next.includes("número")) {
      return [
        "ETAPA: endereço de entrega — já localizamos o logradouro pelo CEP.",
        "Peça somente o número do imóvel em uma frase curta.",
        "Não ofereça cupom ou desconto nesta etapa."
      ].join("\n");
    }
    if (next.includes("complemento")) {
      return [
        "ETAPA: endereço de entrega — já temos o número.",
        "Peça apenas se há algum complemento (apto, bloco, casa). Diga que se não houver, o comprador pode responder 'não tem'.",
        "Não ofereça cupom ou desconto nesta etapa."
      ].join("\n");
    }
    if (next === "frete") {
      return [
        "ETAPA: selecao de frete.",
        "As opçõesde frete ja foram calculadas. Peca ao comprador para escolher uma opcao disponivel.",
        "Nao peca CEP, numero ou complemento novamente.",
        "Nao mencione pagamento, PIX, cartao, cupom ou desconto antes da escolha do frete."
      ].join("\n");
    }
    if (next.includes("confirmar")) {
      return "ETAPA: frete. O CEP informado não retornou endereço — peça que o comprador confira o CEP.";
    }
    return [
      "ETAPA: frete e endereço de entrega.",
      `Próximo passo obrigatório: \"${next}\" — peça explicitamente só isso.`,
      "MUITO IMPORTANTE: Não diga 'cadastro completo', 'pedido em andamento' ou 'encaminhando para finalização'. Apenas peça o CEP de entrega diretamente.",
      "Se falta o CEP, peça os 8 dígitos de CEP antes de qualquer assunto de pagamento.",
      "PROIBIDO antes do frete ficar claro: mencionar 'opções de pagamento', 'checkout' ou 'finalize a compra'.",
      "Não mencione cupom nesta etapa."
    ].join("\n");
  }
  if (stage === "payment") {
    return [
      "ETAPA: pagamento e fechamento.",
      "Agora você DEVE checar o desconto autorizado (em Authorized Offer) e oferecê-lo.",
      "INSTRUÇÃO DE NEGOCIAÇÃO: O sistema autoriza o desconto progressivamente (ex: de 1/3 até 100% do máximo).",
      "Sempre anuncie exatamente o valor que o sistema ativou na Oferta e espere. Se o comprador pedir mais, negue ou aguarde o backend aumentar na próxima rodada.",
      "Pergunte PIX ou cartão.",
      "NUNCA peça senhas, código de segurança do cartão ou dados bancários no chat.",
      "Seja breve (máx. 2 frases)."
    ].join("\n");
  }
  return "ETAPA: pedido finalizado. Agradeça e encerre.";
}

function cartSummary(cart: Cart): string {
  const lines = cart.items
    .map((item) => `${item.quantity}x ${item.name} @ ${item.price.toFixed(2)} ${cart.currency}`)
    .join("; ");
  return `${lines || "(empty)"}; total ${cart.total.toFixed(2)} ${cart.currency}`;
}

export function classifyObjection(message: string): Objection {
  const normalized = message.toLowerCase();
  if (/(frete|envio|shipping|entrega cara)/.test(normalized)) return "shipping_cost";
  if (/(caro|desconto|cupom|preco|preço|valor)/.test(normalized)) return "price";
  if (/(seguro|confiavel|confiável|garantia|golpe)/.test(normalized)) return "trust";
  if (/(cartao|cartão|pix|boleto|pagamento|recusado)/.test(normalized)) return "payment";
  return "unknown";
}

/** Compatibility boundary: a synchronous function cannot judge model meaning. */
export function isSafeGeneratedMessage(message: string, offer?: AuthorizedOffer, review?: GeneratedTextReviewBinding): boolean {
  if (offer && (!review || offer.merchantId !== review.input.merchantId || offer.sessionId !== review.input.sessionId)) return false;
  return matchesGeneratedTextReview(message, review, "checkout", "reply", "authorizedOffer", offer ?? null);
}

/** Offline guidance uses native checkout context; prose cannot prove an action. */
function fallbackReply(
  objection: Objection,
  offer?: AuthorizedOffer,
  stage?: ChatStage,
  missingFields?: string[],
  deliverySummary?: string,
  shippingOptions?: ShippingQuote[]
): ConversationOutput {
  if (stage === "data_collection") {
    return { objection, message: stageMessageForField(missingFields?.[0]) };
  }
  if (stage === "shipping") {
    const next = missingFields?.[0];
    switch (next) {
      case "número":
      case "numero":
        return { objection, message: "Qual é o número do imóvel para a entrega?" };
      case "complemento (ou responda que não tem)":
      case "complemento (ou responda que nao tem)":
        return { objection, message: 'Tem complemento, como apto, bloco ou casa? Se não tiver, responda "Não tem".' };
      case "frete": {
        const count = shippingOptions?.length ?? 0;
        return { objection, message: count > 0
          ? `Calculei ${count} ${count === 1 ? "opção" : "opções"} de frete. Selecione ${count === 1 ? "ela" : "uma delas"} para seguirmos.`
          : "Consulte as opções de frete no checkout para continuar." };
      }
      case "confirmar endereço": {
        // Technical display-label removal only; it never classifies buyer prose.
        const address = deliverySummary?.replace(/^Referência para entrega:\s*/i, "")
          .replace(/\s*·\s*CEP\b.*$/, "").trim();
        return { objection, message: address
          ? `Localizei o endereço pelo CEP: ${address}. Está correto? (Sim/Não)`
          : "Confira o endereço exibido no checkout. Está correto? (Sim/Não)" };
      }
      case "confirmar CEP":
        return { objection, message: "Não consegui localizar esse CEP. Pode conferir os 8 dígitos e enviar de novo?" };
      case "CEP":
        return { objection, message: "Para calcular o frete, pode informar o CEP da entrega?" };
      default:
        return { objection, message: "Confira no checkout o endereço e as opções de entrega para continuar." };
    }
  }
  if (stage === "payment_pending") {
    return { objection, message: "Acompanhe a confirmação do pagamento no checkout." };
  }
  if (stage === "completed") {
    return { objection, message: "Confira o status e os detalhes do pedido no checkout." };
  }
  if (stage === "payment") {
    return { objection, message: "Vamos finalizar seu pedido. Escolha uma das formas de pagamento disponíveis." };
  }
  if (offer?.approved) {
    let label: string | undefined;
    switch (offer.type) {
      case "discount_percent": label = `${offer.value}% de desconto`; break;
      case "discount_fixed": label = `R$${offer.value.toFixed(2)} de desconto`; break;
      case "shipping_free": label = "frete grátis"; break;
      case "shipping_discount_fixed": label = `R$${offer.value.toFixed(2)} de redução no frete`; break;
    }
    if (label) return { objection, message: `Consegui uma condição autorizada para este pedido: ${label}. Quer que eu aplique agora?` };
  }
  return { objection, message: "Vou verificar a melhor condição permitida para este pedido. Se nenhuma oferta for liberada, te mostro a alternativa mais segura para continuar." };
}

function stageMessageForField(field: string | undefined): string {
  switch (field) {
    case "nome": return "Qual é seu nome completo para este pedido?";
    case "email": return "Perfeito. Qual o seu melhor email para o pedido?";
    case "código de verificação": return "Informe o código de 6 dígitos, caso tenha recebido um por e-mail.";
    case "CPF": return "Obrigado. Pode me informar o CPF para emitir a nota?";
    case "telefone": return "Qual é seu celular com DDD para contato sobre o pedido?";
    case "código de verificação do celular": return "Informe o código de verificação do celular, caso tenha recebido um.";
    case "CEP": return "Para calcular o frete, pode informar o CEP da entrega?";
    case "confirmar endereço": return "Confira o endereço exibido no checkout. Está correto? (Sim/Não)";
    default: return "Confira no checkout os dados pendentes para continuar.";
  }
}
