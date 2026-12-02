import assert from "node:assert/strict";
import { test } from "node:test";
import { countSalesDiscoveryRounds, MAX_SALES_DISCOVERY_ROUNDS } from "./sales-discovery.js";
import { sendStoreMessageInputSchema, storefrontConversationInputSchema } from "../contracts/storefront-conversation.schemas.js";

test("expanded discovery equivalent native interaction events keep the same count across wording", () => {
  for (const content of ["Qual sabor prefere?", "Diga qual sabor prefere.", "Encontrei estas opções. Qual sabor prefere?", "Preferência de sabor"]) {
    const history = [{ role: "user", content: "Quero escolher um produto" },
      { role: "assistant", content, interactionKind: "sales_discovery" }] as any;
    assert.equal(countSalesDiscoveryRounds(history), 1);
  }
});

test("expanded discovery a native substantive answer ends the sequence independently of punctuation", () => {
  const history = [{ role: "user", content: "Quero escolher um produto" },
    { role: "assistant", content: "Informe sua preferência.", interactionKind: "sales_discovery" },
    { role: "user", content: "Sem perfume" },
    { role: "assistant", content: "Quer que eu detalhe os ingredientes?", interactionKind: "answer" }] as any;
  assert.equal(countSalesDiscoveryRounds(history), 0);
});

test("expanded discovery caps native rounds and treats untracked legacy state conservatively", () => {
  const history: any[] = [{ role: "assistant", content: "Boas-vindas" }, { role: "user", content: "Quero escolher" }];
  for (let i = 0; i < MAX_SALES_DISCOVERY_ROUNDS + 2; i++) {
    history.push({ role: "assistant", content: "Informe a preferência.", interactionKind: "sales_discovery" }, { role: "user", content: "Resposta" });
  }
  assert.equal(countSalesDiscoveryRounds(history), MAX_SALES_DISCOVERY_ROUNDS);
  assert.equal(countSalesDiscoveryRounds([{ role: "assistant", content: "Qual preferência?" }, { role: "user", content: "Olá" }]), 0);
  for (const content of ["Informe a preferência.", "Encontrei as opções."]) {
    assert.equal(countSalesDiscoveryRounds([{ role: "user", content: "Quero escolher" }, { role: "assistant", content }]), MAX_SALES_DISCOVERY_ROUNDS);
  }
});

test("expanded discovery native history metadata is accepted internally and rejected from buyer JSON", () => {
  const history = [{ role: "user", content: "Quero escolher" },
    { role: "assistant", content: "Informe a preferência.", interactionKind: "sales_discovery" }];
  assert.equal(storefrontConversationInputSchema.safeParse({ userMessage: "Mais detalhes", merchantId: "m", sessionId: "c", storeCategory: "general", history }).success, true);
  assert.equal(sendStoreMessageInputSchema.safeParse({ user_message: "Mais detalhes", merchant_id: "m", conversation_id: "c", history }).success, false);
});
