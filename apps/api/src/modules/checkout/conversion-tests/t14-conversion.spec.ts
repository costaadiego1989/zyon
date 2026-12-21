import test from "node:test";
import assert from "node:assert/strict";
import { http } from "./conversion-http.js";
import { ConversionReadController } from "../presentation/http/conversion-read.controller.js";

test("T14-embedded read requires a token bound to the same merchant and session", async (t) => {
  let enabled = true;
  const { request, claims, getSession } = await http(t, ConversionReadController, () =>
    enabled ? { strategy: "savings", savingsCents: 250 } : undefined
  );
  assert.equal((await request(undefined, { ...claims, merchantId: "different" })).status, 401);
  assert.equal(getSession.mock.callCount(), 0);
  const response = await request();
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { conversion: { strategy: "savings", savingsCents: 250 } });
  enabled = false;
  assert.deepEqual(await (await request()).json(), {});
});

test("T8-C12-local selection filters terms before the payment method is persisted", async t => {
  const { request, db, scope } = await http(t, ConversionReadController, input => ({
    strategy: "savings", payment: [input.paymentSelection ?? input.paymentMethod ?? "unset"],
  }));
  const where = { merchantId_sessionId: scope };
  await db.checkoutSession.update({ where, data: { paymentMethod: "pix" } });
  for (const method of ["credit_card", "debit_card", "boleto", "crypto", "pix"]) {
    const response = await request(undefined, undefined, "&payment_selection=" + method);
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).conversion.payment, [method]);
  }
  assert.equal((await request(undefined, undefined, "&payment_selection=invalid")).status, 400);
  assert.equal((await db.checkoutSession.findUniqueOrThrow({ where })).paymentMethod, "pix");
});
