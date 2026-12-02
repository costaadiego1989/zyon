import assert from "node:assert/strict";
import test from "node:test";
import { CompositeColumnMapper } from "./composite-column-mapper.adapter.js";
import { DeterministicColumnMapper } from "./deterministic-column-mapper.adapter.js";
import { LlmColumnMapper } from "./llm-column-mapper.adapter.js";
import type { ChatCompletionPort, ChatMessage } from "../../../support/domain/ports/chat-completion.port.js";

const mappingIdentity={merchantId:'store-a',jobId:'job-a'};
class StubChat implements ChatCompletionPort {
  constructor(private readonly reply: string | null) {}
  async completeStructured(request: import("../../../support/domain/ports/chat-completion.port.js").StructuredChatRequest) {
    if(request.purpose==='semantic_review'){
      const input=JSON.parse(request.messages[1].content);
      return {content:JSON.stringify({schemaVersion:1,reviewId:input.reviewId,verdict:'ALLOW',confidence:1,reason:'SUPPORTED',claims:[]}),finishReason:'stop',usageKnown:true,usage:{promptTokens:2,completionTokens:2,totalTokens:4}};
    }
    const content=await this.complete(request.messages);
    return content===null?null:{content,finishReason:'stop',usageKnown:true,usage:{promptTokens:2,completionTokens:2,totalTokens:4}};
  }
  async complete(_messages: ChatMessage[]): Promise<string | null> {
    return this.reply;
  }
}

test("uses LLM result when LLM produces a valid mapping", async () => {
  const llmReply = JSON.stringify({ "Nome": "name", "SKU": "sku", "Price": "price" });
  const llm = new LlmColumnMapper(new StubChat(llmReply));
  const det = new DeterministicColumnMapper();
  const composite = new CompositeColumnMapper(llm, det);

  const result = await composite.mapColumns(["Nome", "SKU", "Price"], [], mappingIdentity);
  assert.deepEqual(result.mapping, { Nome: "name", SKU: "sku", Price: "price" });
});

test("falls back to deterministic when LLM returns null", async () => {
  const llm = new LlmColumnMapper(new StubChat(null));
  const det = new DeterministicColumnMapper();
  const composite = new CompositeColumnMapper(llm, det);

  const result = await composite.mapColumns(
    ["Nome do Produto", "Código", "Preço (R$)", "Estoque"],
    [],
    mappingIdentity,
  );
  assert.deepEqual(result.mapping, {
    "Nome do Produto": "name",
    "Código": "sku",
    "Preço (R$)": "price",
    "Estoque": "stock",
  });
});

test("falls back to deterministic when LLM garbage / validator rejects", async () => {
  const llm = new LlmColumnMapper(new StubChat("not json at all"));
  const det = new DeterministicColumnMapper();
  const composite = new CompositeColumnMapper(llm, det);

  const result = await composite.mapColumns(["Name", "SKU", "Price"], [], mappingIdentity);
  assert.deepEqual(result.mapping, {
    Name: "name",
    SKU: "sku",
    Price: "price",
  });
});
