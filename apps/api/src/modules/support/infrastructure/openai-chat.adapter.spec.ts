import {test} from "node:test";
import assert from "node:assert/strict";
import {OpenAIChatAdapter} from "./openai-chat.adapter.js";

test("text support uses DeepSeek when an old OpenAI key is also configured",async()=>{
  const keys=["DEEPSEEK_API_KEY","DEEPSEEK_MODEL","DEEPSEEK_BASE_URL","OPENAI_API_KEY","OPENROUTER_API_KEY"];
  const previous=Object.fromEntries(keys.map(key=>[key,process.env[key]]));
  let requested="",model="";
  try{
    process.env.DEEPSEEK_API_KEY="synthetic-deepseek-key";
    process.env.DEEPSEEK_MODEL="deepseek-chat";
    process.env.DEEPSEEK_BASE_URL="https://api.deepseek.com/v1";
    process.env.OPENAI_API_KEY="synthetic-unfunded-openai-key";
    process.env.OPENROUTER_API_KEY="synthetic-router-key";
    const http={toFetch:()=>async(input:unknown,init:RequestInit)=>{
      requested=String(input);model=JSON.parse(String(init.body)).model;
      return new Response(JSON.stringify({choices:[{message:{content:"Resposta verificada"}}]}));
    }};
    const adapter=new OpenAIChatAdapter(http as never);
    assert.equal(await adapter.complete([{role:"user",content:"Qual é a política?"}]),"Resposta verificada");
    assert.equal(requested,"https://api.deepseek.com/v1/chat/completions");
    assert.equal(model,"deepseek-chat");
  }finally{for(const key of keys){if(previous[key]===undefined)delete process.env[key];else process.env[key]=previous[key];}}
});

test("structured completion preserves provider metadata, signal and usage in one attempt", async () => {
  const before = process.env.DEEPSEEK_API_KEY;
  process.env.DEEPSEEK_API_KEY = "synthetic-deepseek-key";
  const requests: Array<{ url: string; init: RequestInit }> = [];
  const signal = new AbortController().signal;
  try {
    const adapter = new OpenAIChatAdapter(undefined, (async (url, init) => {
      requests.push({ url: String(url), init: init! });
      return new Response(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: '{"schemaVersion":1}' } }],
        usage: { prompt_tokens: 12, completion_tokens: 4, total_tokens: 16 } }));
    }) as typeof fetch);
    const result = await adapter.completeStructured({ messages: [{ role: "user", content: "JSON contextual" }],
      responseFormat: { type: "json_object" }, signal, maxTokens: 120, temperature: 0 });
    assert.deepEqual(result, { content: '{"schemaVersion":1}', finishReason: "stop", toolCalls: undefined,
      usageKnown: true, usage: { promptTokens: 12, completionTokens: 4, totalTokens: 16 } });
    assert.equal(requests.length, 1); assert.equal(requests[0].url, "https://api.deepseek.com/v1/chat/completions");
    assert.equal(requests[0].init.signal, signal);
    assert.deepEqual(JSON.parse(String(requests[0].init.body)), { model: "deepseek-chat",
      messages: [{ role: "user", content: "JSON contextual" }], response_format: { type: "json_object" }, max_tokens: 120, temperature: 0, stream: false });
  } finally { if (before === undefined) delete process.env.DEEPSEEK_API_KEY; else process.env.DEEPSEEK_API_KEY = before; }
});

test("structured completion retains refusal and truncation rather than succeeding as plain text", async () => {
  const before = process.env.DEEPSEEK_API_KEY;
  process.env.DEEPSEEK_API_KEY = "synthetic-deepseek-key";
  try {
    for (const finish of ["length", "content_filter"]) {
      let attempts = 0;
      const adapter = new OpenAIChatAdapter(undefined, (async () => {
        attempts++;
        return new Response(JSON.stringify({ choices: [{ finish_reason: finish, message: { content: "{}", refusal: "refused" } }],
          usage: { prompt_tokens: 2, completion_tokens: 1, total_tokens: 3 } }));
      }) as typeof fetch);
      const result = await adapter.completeStructured({ messages: [], responseFormat: { type: "json_object" }, maxTokens: 120, temperature: 0 });
      assert.equal(result?.finishReason, finish); assert.equal(result?.refusal, "refused");
      assert.deepEqual(result?.usage, { promptTokens: 2, completionTokens: 1, totalTokens: 3 }); assert.equal(attempts, 1);
    }
  } finally { if (before === undefined) delete process.env.DEEPSEEK_API_KEY; else process.env.DEEPSEEK_API_KEY = before; }
});

test("structured completion abort or failure never retries or switches provider", async () => {
  const before = process.env.DEEPSEEK_API_KEY;
  process.env.DEEPSEEK_API_KEY = "synthetic-deepseek-key";
  try {
    for (const abort of [false, true]) {
      let attempts = 0; const signal = abort ? AbortSignal.abort() : new AbortController().signal;
      const adapter = new OpenAIChatAdapter(undefined, (async (_url, init) => {
        attempts++; assert.equal(init?.signal, signal); signal.throwIfAborted(); throw new Error("PRIVATE_PROVIDER_ERROR");
      }) as typeof fetch);
      assert.equal(await adapter.completeStructured({ messages: [], responseFormat: { type: "json_object" }, signal, maxTokens: 120, temperature: 0 }), null);
      assert.equal(attempts, 1);
    }
  } finally { if (before === undefined) delete process.env.DEEPSEEK_API_KEY; else process.env.DEEPSEEK_API_KEY = before; }
});

test("structured completion rejects legacy function calls even beside valid JSON", async () => {
  const before = process.env.DEEPSEEK_API_KEY;
  process.env.DEEPSEEK_API_KEY = "synthetic-deepseek-key";
  try {
    const adapter = new OpenAIChatAdapter(undefined, (async () => new Response(JSON.stringify({ choices: [{ finish_reason: "stop",
      message: { content: '{"verdict":"ALLOW"}', function_call: { name: "apply_discount", arguments: "{}" } } }],
      usage: { prompt_tokens: 2, completion_tokens: 1, total_tokens: 3 } }))) as typeof fetch);
    const result = await adapter.completeStructured({ messages: [], responseFormat: { type: "json_object" }, maxTokens: 120, temperature: 0 });
    assert.equal(result?.outputError, "invalid_tool_calls"); assert.equal(result?.content, "");
    assert.equal(result?.toolCalls, undefined); assert.equal(result?.usage.totalTokens, 3);
  } finally { if (before === undefined) delete process.env.DEEPSEEK_API_KEY; else process.env.DEEPSEEK_API_KEY = before; }
});
