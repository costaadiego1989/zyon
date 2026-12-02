import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs";
import ts from "typescript";
import * as supportHelpers from "./handlers/support.handlers.js";

function fixture(response: () => Promise<unknown>, merchantId: string | undefined = "audit") {
  const source = ts.createSourceFile("useSupportPanel.ts", fs.readFileSync(new URL("./viewmodels/useSupportPanel.ts", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true);
  let callback: ts.Expression | undefined;
  function visit(node: ts.Node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(source) === "sendMessage" && node.initializer && ts.isCallExpression(node.initializer)) callback = node.initializer.arguments[0];
    ts.forEachChild(node, visit);
  }
  visit(source); assert.ok(callback);
  const messages: any[] = [], tickets: string[] = [], requests: any[] = [], loading: boolean[] = [];
  const bindings = { merchantId, sessionIdRef: { current: "session" }, faqItems: [{ question: "Prazo de entrega", answer: "STALE_FAQ" }],
    setMessages: (update: any) => { messages.splice(0, messages.length, ...update(messages)); },
    setInput: () => {}, setView: () => {}, setIsLoading: (value: boolean) => loading.push(value),
    setTicketId: (id: string) => tickets.push(id), ...supportHelpers,
    setTimeout: (work: () => void) => work(),
    sendSupportChat: async (request: unknown) => { requests.push(request); return response(); } };
  const code = ts.transpileModule(`const callback = ${callback.getText(source)}`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  return { send: new Function(...Object.keys(bindings), code + "\nreturn callback;")(...Object.values(bindings)), messages, tickets, requests, loading };
}

const unavailable = "Não consegui confirmar o envio ou o encaminhamento agora. Consulte o atendimento antes de tentar novamente.";

test("expanded support-client failure reports unknown outcome without a ticket promise or retry", async () => {
  const f = fixture(async () => { throw Error("controlled_timeout"); });
  await f.send("Preciso consultar meu pedido", false);
  assert.deepEqual(f.requests, [{ merchant_id: "audit", message: "Preciso consultar meu pedido", session_id: "session" }]);
  assert.deepEqual(f.tickets, []); assert.equal(f.messages.at(-1).text, unavailable); assert.equal(f.loading.at(-1), false);
});

test("expanded support-client missing merchant cannot manufacture a handoff", async () => {
  const f = fixture(async () => assert.fail("must not call"), "");
  await f.send("Quero atendimento", false);
  assert.deepEqual(f.requests, []); assert.deepEqual(f.tickets, []); assert.equal(f.messages.at(-1).text, unavailable);
});

test("expanded support-client successful native handoff preserves the confirmed ticket and reply", async () => {
  const f = fixture(async () => ({ reply: "Solicitação registrada. Referência: confirmed-ticket", handoff: { ticketId: "confirmed-ticket" } }));
  await f.send("Falar com atendente", false);
  assert.deepEqual(f.tickets, ["confirmed-ticket"]); assert.equal(f.messages.at(-1).text, "Solicitação registrada. Referência: confirmed-ticket");
  assert.equal(f.requests.length, 1); assert.equal(f.loading.at(-1), false);
});

test("expanded support-client FAQ clicks use the current backend response instead of a local prose shortcut", async () => {
  const f = fixture(async () => ({ reply: "Consulte a cotação atual do pedido." }));
  await f.send("Prazo de entrega", true);
  assert.equal(f.requests.length, 1); assert.equal(f.messages.at(-1).text, "Consulte a cotação atual do pedido.");
  assert.deepEqual(f.tickets, []);
});
