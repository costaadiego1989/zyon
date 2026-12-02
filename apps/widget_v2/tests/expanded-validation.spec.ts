import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { useCheckoutStore } from "../src/store/checkout-store.js";
import type { ChatResponse } from "../src/api/checkout-session.js";

const initial = useCheckoutStore.getInitialState();
afterEach(() => { useCheckoutStore.getState().stopPolling(); useCheckoutStore.setState(initial, true); });

async function respond(response: ChatResponse) {
  const sent: string[] = [];
  useCheckoutStore.setState({ ...initial, status: "active", leadRegistered: true,
    api: { chat: async (text: string) => { sent.push(text); return response; } } as never,
  }, true);
  await useCheckoutStore.getState().sendMessage("Continuar com os dados");
  const state = useCheckoutStore.getState();
  assert.deepEqual(sent, ["Continuar com os dados"]);
  assert.equal(state.isTyping, false);
  assert.equal(state.paymentIntent, null, "rendering controls cannot create a payment");
  return state.messages.at(-1)!;
}

test("expanded widget: pending field controls do not depend on address confirmation wording", async () => {
  for (const message of ["Seu endereço está correto. Informe o número.", "O endereço não está correto; confira o número.",
    "Sobre o endereço, confirme o número do imóvel.", "Continue preenchendo o dado solicitado."]) {
    const output = await respond({ message, stage: "shipping", missing_fields: ["número"] });
    assert.equal(output.text, message);
    assert.deepEqual(output.blocks, [{ type: "form_field", data: { field: "address_number", label: "Número do endereço", placeholder: "Ex.: 100, apto 12" } }]);
    assert.equal(output.checkoutStage, "shipping");
  }
  const output = await respond({ message: "O endereço está correto. Complete os dados.", experience: { stage: "shipping" },
    missing_fields: ["complemento (ou responda que não tem)"] });
  assert.equal(output.blocks?.[0]?.data?.field, "address_complement");
});

test("expanded widget: structured confirmation blocks and native choices survive neutral prose", async () => {
  const blocks = [{ type: "address_confirmation", data: { formatted: "Rua QA, 10" } }];
  const output = await respond({ message: "Confira os dados exibidos.", stage: "shipping", missing_fields: ["confirmar endereço"],
    blocks, quick_replies: ["Sim", "Não"] });
  assert.deepEqual(output.blocks, blocks);
  assert.deepEqual(output.quickReplies, ["Sim", "Não"]);
  const textOnly = await respond({ message: "Confira os dados exibidos.", stage: "shipping", missing_fields: ["confirmar endereço"], quick_replies: ["Sim", "Não"] });
  assert.deepEqual(textOnly.blocks, []);
  assert.deepEqual(textOnly.quickReplies, ["Sim", "Não"]);
});
