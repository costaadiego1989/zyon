import test from "node:test";
import assert from "node:assert/strict";
import { http } from "./conversion-http.js";
import { ConversionActionController } from "../presentation/http/conversion-action.controller.js";
import { conversionButtons, answerConversion } from "../../whatsapp-channel/application/services/whatsapp-conversion-buttons.js";
import type { ConversionAction } from "@zyon/shared-types";

for (const decision of ["accept", "decline"] as const) {
  test("T26-signed " + decision + " rejects old and altered choices, replay is idempotent", async (t) => {
    const action: ConversionAction = {
      kind: "complement", offerId: "a".repeat(64), productId: "p", name: "Capa", priceCents: 500, revision: "0",
    };
    const { scope, service, tokens, getSession } = await http(t, ConversionActionController, () => ({
      strategy: "savings", action,
    }));
    const choices = conversionButtons(tokens, scope, { strategy: "savings", action }).choices;
    const button = choices[decision === "accept" ? 0 : 1]!;
    assert.equal(button.label, decision === "accept" ? "Adicionar" : "Agora não");
    assert.match(String(button.args.signature), /^[0-9a-f]{64}$/);
    const execute = (args: Record<string, unknown>) => answerConversion(tokens, service, scope, args);
    await assert.rejects(execute({ ...button.args, decision: decision === "accept" ? "decline" : "accept" }));
    await assert.rejects(answerConversion(tokens, service, { ...scope, sessionId: "other" }, button.args));
    const old = conversionButtons(tokens, scope, { strategy: "savings", action: { ...action, revision: "4" } });
    await assert.rejects(execute(old.choices[0]!.args));
    const first = await execute(button.args);
    assert.equal(first.decision, decision);
    assert.deepEqual(await execute(button.args), first);
    assert.equal((await getSession(scope.merchantId, scope.sessionId)).persistenceVersion, decision === "accept" ? 1 : 0);
    await assert.rejects(execute(choices[decision === "accept" ? 1 : 0]!.args));
  });
}
