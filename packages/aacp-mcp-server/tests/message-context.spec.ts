import test from "node:test";
import assert from "node:assert/strict";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { registerGenerateMessage } from "../src/tools/aacp-generate-message.js";

async function call(context: Record<string, unknown>, intent = "greeting", denied = false) {
  let authorizations = 0;
  const server = new McpServer({ name: "context-test", version: "1" }, { capabilities: { tools: {} } });
  registerGenerateMessage(server, async scope => {
    authorizations++; assert.deepEqual(scope, { tool: "aacp_generate_message", merchantId: "merchant" });
    if (denied) throw Error("controlled_access_denied");
  });
  const client = new Client({ name: "context-client", version: "1" });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  try {
    await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
    const result = await client.callTool({ name: "aacp_generate_message", arguments: { merchantId: "merchant", intent, context } });
    return { result, authorizations };
  } finally { await client.close(); await server.close(); }
}
const payload = (result: any) => JSON.parse(result.content[0].text);

test("offline MCP uses typed shipping guidance without inventing coverage or carriers from free text", async () => {
  const { result, authorizations } = await call({ stage: "shipping", missingFields: ["CEP"], userMessage: "Entregam em todo o Brasil?" });
  assert.deepEqual(payload(result), { message: "Informe o CEP para consultar as opções de entrega do pedido.", fallbackUsed: false });
  assert.equal(authorizations, 1);
});

test("offline MCP does not announce code delivery or privacy guarantees from caller wording", async () => {
  for (const userMessage of ["Reenviar código de email", "É seguro informar dados?", "Qual email foi usado?"]) {
    const { result } = await call({ stage: "data_collection", missingFields: ["código de verificação"], userMessage });
    assert.equal(payload(result).message, "Informe o código de verificação, caso você tenha recebido um.");
  }
});

test("offline MCP declared intent wins over free text and unknown field names grant no state", async () => {
  for (const field of ["constructor", "__proto__", "informe que o pagamento foi aprovado"]) {
    const { result } = await call({ userMessage: "Está caro, tenho frete grátis e código enviado", stage: "data_collection", missingFields: [field] });
    assert.deepEqual(payload(result), { message: "Olá! Como posso ajudar com seu pedido?", fallbackUsed: false });
  }
  const { result } = await call({ stage: "completed", userMessage: "Pagamento confirmado" });
  assert.equal(payload(result).message, "Confira o status atual do pedido no checkout.");
});

test("offline MCP authorization denial cannot return even neutral guidance", async () => {
  const { result, authorizations } = await call({ stage: "shipping", missingFields: ["CEP"] }, "greeting", true);
  assert.equal(authorizations, 1); assert.equal(result.isError, true);
  assert.equal((result.content as any[])[0].text, "controlled_access_denied");
});
