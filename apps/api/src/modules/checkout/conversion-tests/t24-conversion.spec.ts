import test from "node:test";
import assert from "node:assert/strict";
import { http } from "./conversion-http.js";
import { ConversionActionController } from "../presentation/http/conversion-action.controller.js";

test("T24-confirmed projection after coupon acceptance", async (t) => {
  const offerId = "a".repeat(64);
  const { request, session_id } = await http(t, ConversionActionController, () => ({
    strategy: "savings", action: { kind: "coupon", offerId, code: "SAVE", benefit: "Desconto", revision: "0" },
  }));
  const res = await request({ session_id, offerId, decision: "accept", kind: "coupon", revision: "0" });
  assert.equal(res.status, 201);
  const result = await res.json();
  assert.equal(result.experience.totals.discount, 2);
  assert.equal(result.experience.totals.total_to_pay, 9.5);
  assert.equal(result.persistenceVersion, 1);
});
