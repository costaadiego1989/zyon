import assert from "node:assert/strict";
import test from "node:test";
import { LangGraphChatAgent, OpenRouterProvider } from "@zyon/conversation-engine";
import { StorefrontLangGraphAgent } from "./store-langgraph-agent.js";
import { buildExecutableStoreTools } from "../../domain/tools/index.js";
import { STOREFRONT_MODEL_FALLBACK } from "../../domain/contracts/storefront-model-output.schema.js";

const usage = { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 };

test("tool boundary integration rejects invalid zero-argument calls", async () => {
  const effects: unknown[] = [], tokens: string[] = [], callbacks: unknown[] = [], phases: string[] = [];
  const provider = new OpenRouterProvider({ apiKey: "synthetic-no-network", fetchFn: (async (_url, init) => {
    const body = JSON.parse(String(init?.body)), phase = JSON.parse(body.messages[0].content).id;
    phases.push(phase);
    if (phase === "storefront.intent") return new Response(JSON.stringify({ choices: [{ finish_reason: "stop", message: {
      content: JSON.stringify({ schemaVersion: 2, domain: "STORE_SUPPORT", intent: "COMPLEX_QUESTION", confidence: 1,
        requiresTool: false, needsProductDiscovery: false }),
    } }], usage }));
    assert.equal(phase, "storefront.sales");
    return new Response(JSON.stringify({ choices: [{ finish_reason: "tool_calls", message: {
      content: JSON.stringify({ schemaVersion: 1, message: "PRIVATE_UNVALIDATED_CANDIDATE" }),
      tool_calls: [{ id: "invalid", type: "function", function: { name: "list_categories", arguments: "{" } }],
    } }], usage }));
  }) as typeof fetch });
  const agent = new StorefrontLangGraphAgent({ provider, structuredRouting: true,
    toolHandlers: { listCategories: async () => { effects.push("unauthorized_read"); return { categories: [] }; } } as never });
  const result = await agent.run({ merchantId: "merchant", sessionId: "session", cartId: "cart", storeCategory: "books", history: [],
    userMessage: "Pode me contar como funciona a loja?", callbacks: { onToken: value => tokens.push(value),
      onToolCall: (name, args) => callbacks.push({ name, args }) } });
  assert.deepEqual(effects, []); assert.deepEqual(callbacks, []); assert.deepEqual(result.toolsUsed, []);
  assert.equal(result.message, STOREFRONT_MODEL_FALLBACK); assert.deepEqual(tokens, [STOREFRONT_MODEL_FALLBACK]);
  assert.deepEqual(result.blocks, []); assert.deepEqual(result.usage, { promptTokens: 40, completionTokens: 20, totalTokens: 60 });
  assert.deepEqual(phases, ["storefront.intent", "storefront.sales"]);
  assert.equal(JSON.stringify(result).includes("PRIVATE_"), false);
});

test("tool boundary integration keeps Zod before the handler", async () => {
  const effects: unknown[] = [], cart = { cartId: "cart", items: [], total: 0, itemCount: 0 };
  const tools = buildExecutableStoreTools({ merchantId: "merchant", sessionId: "session", handlers: {
    addItemToCart: async (args: Record<string, unknown>) => { effects.push(args); return cart; },
  } as never });
  let attempts = 0;
  for (const [args, expected] of [
    [{ variantId: "variant", quantity: "2" }, { ok: false, error: "invalid_tool_arguments", code: "invalid_tool_arguments" }],
    [{ variantId: "variant", quantity: 2, merchantId: "foreign" }, { ok: false, error: "invalid_tool_arguments", code: "invalid_tool_arguments" }],
    [{ variantId: "variant", quantity: 2 }, { ok: true, data: cart }],
  ] as const) {
    const provider = new OpenRouterProvider({ apiKey: "synthetic-no-network", fetchFn: (async () => {
      attempts++;
      return new Response(JSON.stringify({ choices: [{ finish_reason: "tool_calls", message: { content: null,
        tool_calls: [{ id: "operation", type: "function", function: { name: "add_item_to_cart", arguments: JSON.stringify(args) } }],
      } }], usage }));
    }) as typeof fetch });
    const result = await provider.chat({ messages: [] });
    assert.equal(result.outputError, undefined);
    assert.deepEqual(result.toolCalls, [{ id: "operation", name: "add_item_to_cart", args }]);
    const tool = tools.find(value => value.name === result.toolCalls![0]!.name)!;
    assert.deepEqual(await tool.execute(result.toolCalls![0]!.args), expected);
    assert.deepEqual(effects, expected.ok ? [{ variantId: "variant", quantity: 2 }] : []);
  }
  assert.equal(attempts, 3);
});

test("tool boundary integration rejects malformed completion metadata before effects", async () => {
  for (const finish of [false, 0, null, ""]) {
    const effects: number[] = [], tokens: string[] = [], toolCallbacks: string[] = []; let attempts = 0;
    const provider = new OpenRouterProvider({ apiKey: "synthetic-no-network", fetchFn: (async () => {
      attempts++;
      return new Response(JSON.stringify({ choices: [{ finish_reason: finish, message: {
        content: "PRIVATE_UNVALIDATED_CANDIDATE", tool_calls: [{ id: "operation", type: "function",
          function: { name: "apply_discount", arguments: '{"discount_percent":7}' } }],
      } }], usage }));
    }) as typeof fetch });
    const agent = new LangGraphChatAgent({ provider, toolHandlers: {
      applyDiscount: async (args: { discount_percent: number }) => { effects.push(args.discount_percent); return { approved: true }; },
    } as never, safety: { isSafe: () => ({ safe: true }) } });
    const result = await agent.run({ merchantId: "merchant", sessionId: "session", userMessage: "Oi", history: [],
      callbacks: { onToken: text => { tokens.push(text); }, onToolCall: name => { toolCallbacks.push(name); } } });
    assert.deepEqual(effects, []); assert.deepEqual(toolCallbacks, []); assert.deepEqual(result.toolsUsed, []);
    assert.equal(result.message, "Como posso ajudar com o seu pedido?"); assert.deepEqual(tokens, [result.message]);
    assert.deepEqual(result.usage, { promptTokens: 20, completionTokens: 10, totalTokens: 30 });
    assert.equal(attempts, 1); assert.equal(JSON.stringify(result).includes("PRIVATE_"), false);
  }
});
