import test from "node:test";
import assert from "node:assert/strict";
import {
  LangGraphChatAgent,
  type AgentState,
  type ChatAgentDeps,
  type ChatAgentCallbacks
} from "./langgraph-agent.js";
import type { OpenRouterChatMessage } from "./openrouter-provider.js";

// ─── Fake provider ─────────────────────────────────────────────────────────

interface FakeProvider {
  chat: (input: { messages: OpenRouterChatMessage[]; tools?: unknown }) => Promise<{
    content: string;
    toolCalls?: Array<{ name: string; args: Record<string, unknown> }>;
    usage: { promptTokens: number; completionTokens: number; totalTokens: number };
  }>;
}

function makeProvider(content: string, toolCall?: { name: string; args: Record<string, unknown> }): FakeProvider {
  return {
    chat: async () => ({
      content,
      toolCalls: toolCall ? [toolCall] : undefined,
      usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 }
    })
  };
}

const baseDeps: ChatAgentDeps = {
  provider: makeProvider("Ola! Como posso ajudar?") as never,
  tools: [],
  toolHandlers: {
    searchCatalog: async () => [],
    checkShipping: async () => ({ zip: "01310100", options: [] }),
    checkInventory: async () => ({ sku: "x", inStock: true, qty: 1 }),
    getBuyerHistory: async () => ({ purchases: 0, lifetimeValue: 0 }),
    applyDiscount: async ({ discount_percent }: { discount_percent: number }) => ({
      approved: false,
      discount_percent,
      reason: "no_offer_in_context"
    })
  },
  model: "anthropic/claude-sonnet-4",
  safety: {
    isSafe: (text: string) => ({ safe: text.length > 0, reason: text.length === 0 ? "empty" : undefined })
  }
};

// ─── Initial state ─────────────────────────────────────────────────────────

test("LangGraphChatAgent.run returns greeting message when LLM produces greeting", async () => {
  const agent = new LangGraphChatAgent(baseDeps);
  const result = await agent.run({
    sessionId: "chk_1",
    merchantId: "mrc_1",
    userMessage: "oi",
    history: []
  });
  assert.equal(result.state, "greeting");
  assert.ok(result.message.length > 0);
});

test("LangGraphChatAgent.run transitions to objection_handling on an explicitly reviewed price assessment", async () => {
  let captured: OpenRouterChatMessage[] = [];
  const provider: FakeProvider = {
    chat: async (input) => {
      captured = input.messages;
      return {
        content: "Posso verificar uma condicao autorizada.",
        usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 }
      };
    }
  };
  const agent = new LangGraphChatAgent({ ...baseDeps, provider: provider as never,
    safety: { isSafe: () => ({ safe: true, buyerObjection: "price" }) } });
  const result = await agent.run({
    sessionId: "chk_1",
    merchantId: "mrc_1",
    userMessage: "esta caro",
    history: []
  });
  assert.equal(result.state, "objection_handling");
  assert.equal(result.objection, "price");
  // system prompt must include merchant rules
  const system = captured.find((m) => m.role === "system");
  assert.ok(system, "must have system message");
});

test("LangGraphChatAgent.run transitions to offer_proposal when LLM requests tool", async () => {
  let calls = 0;
  const provider: FakeProvider = {
    chat: async () => {
      calls += 1;
      if (calls === 1) {
        return {
          content: "",
          toolCalls: [{ name: "search_catalog", args: { query: "camiseta" } }],
          usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 }
        };
      }
      return {
        content: "Encontrei a camiseta por R$100.",
        usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 }
      };
    }
  };
  const agent = new LangGraphChatAgent({
    ...baseDeps,
    provider: provider as never,
    tools: [
      {
        name: "search_catalog",
        description: "find products",
        parameters: { type: "object", properties: {} }
      }
    ]
  });
  const result = await agent.run({
    sessionId: "chk_1",
    merchantId: "mrc_1",
    userMessage: "tem camiseta?",
    history: []
  });
  assert.ok(calls >= 2, "must run at least two LLM turns (tool call + final)");
  assert.match(result.message, /camiseta/);
});

test("LangGraphChatAgent scopes tool calls to the active merchant and checkout session", async () => {
  let calls = 0;
  let receivedContext: { merchantId: string; sessionId: string } | undefined;
  const provider: FakeProvider = {
    chat: async () => {
      calls += 1;
      if (calls === 1) {
        return {
          content: "",
          toolCalls: [{ name: "search_catalog", args: { query: "camiseta" } }],
          usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 }
        };
      }
      return {
        content: "Encontrei uma camiseta.",
        usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 }
      };
    }
  };
  const agent = new LangGraphChatAgent({
    ...baseDeps,
    provider: provider as never,
    tools: [{ name: "search_catalog", description: "find products", parameters: { type: "object", properties: {} } }],
    toolHandlers: {
      ...baseDeps.toolHandlers,
      searchCatalog: async (_args, context) => {
        receivedContext = context;
        return [];
      }
    }
  });

  await agent.run({
    merchantId: "mrc_isolated",
    sessionId: "chk_isolated",
    userMessage: "tem camiseta?",
    history: []
  });

  assert.deepEqual(receivedContext, { merchantId: "mrc_isolated", sessionId: "chk_isolated" });
});

test("LangGraphChatAgent.run falls back to safe message when LLM output unsafe", async () => {
  const provider: FakeProvider = {
    chat: async () => ({
      content: "",
      usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 }
    })
  };
  const safety = {
    isSafe: (text: string) =>
      text.length === 0 ? { safe: false, reason: "empty" } : { safe: true }
  };
  const agent = new LangGraphChatAgent({ ...baseDeps, provider: provider as never, safety });
  const result = await agent.run({
    sessionId: "chk_1",
    merchantId: "mrc_1",
    userMessage: "oi",
    history: []
  });
  // LLM returned empty content → safety says unsafe → deterministic fallback runs
  assert.ok(result.message.length > 0, "must return fallback message");
});

// ─── Token accounting & budget ─────────────────────────────────────────────

test("LangGraphChatAgent.run returns token usage from the run", async () => {
  const agent = new LangGraphChatAgent(baseDeps);
  const result = await agent.run({
    sessionId: "chk_1",
    merchantId: "mrc_1",
    userMessage: "oi",
    history: []
  });
  assert.equal(result.usage.totalTokens, 15);
  assert.equal(result.usage.promptTokens, 10);
  assert.equal(result.usage.completionTokens, 5);
});

test("LangGraphChatAgent.run throws when cost budget is exhausted", async () => {
  const agent = new LangGraphChatAgent({
    ...baseDeps,
    budgetCents: 0
  });
  await assert.rejects(
    () =>
      agent.run({
        sessionId: "chk_1",
        merchantId: "mrc_1",
        userMessage: "oi",
        history: []
      }),
    /budget_exceeded|agent_budget_exhausted/
  );
});

// ─── Callbacks ─────────────────────────────────────────────────────────────

test("LangGraphChatAgent fires onToken callback for streamed tokens (best-effort)", async () => {
  const events: string[] = [];
  const callbacks: ChatAgentCallbacks = {
    onToken: (t) => events.push(t),
    onToolCall: (name) => events.push(`tool:${name}`),
    onStateChange: (s) => events.push(`state:${s}`)
  };
  const provider: FakeProvider = {
    chat: async () => ({
      content: "ok",
      usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 }
    })
  };
  const agent = new LangGraphChatAgent({ ...baseDeps, provider: provider as never });
  await agent.run({
    sessionId: "chk_1",
    merchantId: "mrc_1",
    userMessage: "oi",
    history: [],
    callbacks
  });
  // Must at least emit a state change to greeting.
  assert.ok(events.some((e) => e === "state:greeting"));
});

test("LangGraphChatAgent returns AgentState typed result", async () => {
  const agent = new LangGraphChatAgent(baseDeps);
  const result = await agent.run({
    sessionId: "chk_1",
    merchantId: "mrc_1",
    userMessage: "oi",
    history: []
  });
  const states: AgentState[] = [
    "greeting",
    "objection_handling",
    "offer_proposal",
    "checkout_assist",
    "payment",
    "completion"
  ];
  assert.ok(states.includes(result.state));
});

const reviewedInput = { merchantId: "review_merchant", sessionId: "review_session", userMessage: "Oi", history: [] };
const reviewedFallback = "Como posso ajudar com o seu pedido?";

test("reviewed delivery waits for async approval", async () => {
  const tokens: string[] = [], reviewed: string[] = [];
  let allow!: (verdict: { safe: boolean }) => void, entered!: () => void, settled = false;
  const verdict = new Promise<{ safe: boolean }>(resolve => { allow = resolve; });
  const started = new Promise<void>(resolve => { entered = resolve; });
  const candidate = "Posso ajudar a escolher um produto?";
  const agent = new LangGraphChatAgent({ ...baseDeps, provider: makeProvider(candidate) as never,
    safety: { isSafe: text => { reviewed.push(text); entered(); return verdict; } } });
  const pending = agent.run({ ...reviewedInput, callbacks: { onToken: text => { tokens.push(text); } } })
    .then(result => { settled = true; return result; });
  await started;
  try {
    assert.deepEqual(tokens, []); assert.equal(settled, false); assert.deepEqual(reviewed, [candidate]);
  } finally { allow({ safe: true }); }
  const result = await pending;
  assert.equal(result.message, candidate); assert.deepEqual(tokens, [candidate]);
  assert.deepEqual(result.usage, { promptTokens: 10, completionTokens: 5, totalTokens: 15 });
});

test("reviewed delivery rejects before the callback", async t => {
  for (const asyncReview of [false, true]) await t.test(asyncReview ? "async" : "sync", async () => {
    const tokens: string[] = [], candidate = "PRIVATE_UNREVIEWED_CANDIDATE";
    const agent = new LangGraphChatAgent({ ...baseDeps, provider: makeProvider(candidate) as never,
      safety: { isSafe: text => { assert.equal(text, candidate); return asyncReview ? Promise.resolve({ safe: false }) : { safe: false }; } } });
    const result = await agent.run({ ...reviewedInput, callbacks: { onToken: text => { tokens.push(text); } } });
    assert.equal(result.message, reviewedFallback); assert.deepEqual(tokens, [reviewedFallback]);
    assert.equal(JSON.stringify(result).includes(candidate), false);
  });
});

test("reviewed delivery rejects before the callback for malformed verdicts", async t => {
  for (const verdict of [{ safe: "false" }, { safe: "true" }, { safe: 1 }, { safe: 0 }, { safe: null }, {}, undefined, null, true]) {
    for (const asyncReview of [false, true]) await t.test(`${JSON.stringify(verdict)} async=${asyncReview}`, async () => {
      const tokens: string[] = []; let reviews = 0;
      const agent = new LangGraphChatAgent({ ...baseDeps, provider: makeProvider("PRIVATE_UNREVIEWED_CANDIDATE") as never,
        safety: { isSafe: () => { reviews++; return (asyncReview ? Promise.resolve(verdict) : verdict) as never; } } });
      const result = await agent.run({ ...reviewedInput, callbacks: { onToken: text => { tokens.push(text); } } });
      assert.equal(result.message, reviewedFallback); assert.deepEqual(tokens, [reviewedFallback]);
      assert.equal(JSON.stringify(result).includes("PRIVATE_"), false); assert.equal(reviews, 1);
    });
  }
});

test("reviewed delivery fails closed on reviewer errors", async t => {
  for (const asyncReview of [false, true]) await t.test(asyncReview ? "async rejection" : "sync throw", async () => {
    const tokens: string[] = [];
    const agent = new LangGraphChatAgent({ ...baseDeps, provider: makeProvider("PRIVATE_UNREVIEWED_CANDIDATE") as never,
      safety: { isSafe: () => { const error = new Error("PRIVATE_REVIEW_ERROR"); if (asyncReview) return Promise.reject(error); throw error; } } });
    const result = await agent.run({ ...reviewedInput, callbacks: { onToken: text => { tokens.push(text); } } });
    assert.equal(result.message, reviewedFallback); assert.deepEqual(tokens, [reviewedFallback]);
    assert.deepEqual(result.usage, { promptTokens: 10, completionTokens: 5, totalTokens: 15 });
    assert.equal(JSON.stringify(result).includes("PRIVATE_"), false);
  });
});

test("reviewed delivery preserves committed tool effects", async () => {
  const committed: number[] = [], tokens: string[] = [], receipts: unknown[] = [];
  let calls = 0, reviews = 0;
  const receipt = { approved: true, discount_percent: 10, offerId: "backend_offer" };
  const provider = { chat: async () => ({
    content: ++calls === 1 ? "" : "PRIVATE_UNREVIEWED_CANDIDATE",
    ...(calls === 1 ? { toolCalls: [{ id: "operation", name: "apply_discount", args: { discount_percent: 10 } }] } : {}),
    usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
  }) };
  const agent = new LangGraphChatAgent({ ...baseDeps, provider: provider as never,
    toolHandlers: { ...baseDeps.toolHandlers, applyDiscount: async ({ discount_percent }, context) => {
      assert.deepEqual(context, { merchantId: "review_merchant", sessionId: "review_session" });
      committed.push(discount_percent); return receipt;
    } }, safety: { isSafe: async () => { reviews++; throw new Error("PRIVATE_REVIEW_ERROR"); } } });
  const result = await agent.run({ ...reviewedInput, callbacks: { onToken: text => { tokens.push(text); },
    onToolResult: (name, value) => { receipts.push({ name, value }); } } });
  assert.deepEqual(committed, [10]); assert.deepEqual(receipts, [{ name: "apply_discount", value: { ok: true, data: receipt } }]);
  assert.equal(result.message, reviewedFallback); assert.deepEqual(tokens, [reviewedFallback]);
  assert.deepEqual(result.toolsUsed, ["apply_discount"]);
  assert.deepEqual(result.usage, { promptTokens: 20, completionTokens: 10, totalTokens: 30 });
  assert.equal(calls, 2); assert.equal(reviews, 1);
});
