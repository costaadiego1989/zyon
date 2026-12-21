import test from "node:test";
import assert from "node:assert/strict";
import { http } from "./conversion-http.js";
import { ConversionActionController } from "../presentation/http/conversion-action.controller.js";
for (const decision of ["accept", "decline"]) {
  test("T15-embed " + decision + " rejects altered, expired and unauthorized actions", async (t) => {
    const offerId = "a".repeat(64);
    let expired = false;
    const { request, session_id, claims, getSession } = await http(t, ConversionActionController, () => ({
      strategy: "savings",
      action: {
        kind: "coupon",
        offerId,
        code: "SAVE",
        benefit: "Desconto",
        revision: "0",
        expiresAt: new Date(Date.now() + (expired ? -60000 : 60000)).toISOString(),
      },
    }));
    const body = { session_id, offerId, decision, kind: "coupon", revision: "0" };
    assert.equal((await request(body, { ...claims, scopes: ["checkout:start"] })).status, 403);
    assert.equal((await request({ ...body, price: 10 })).status, 400);
    assert.equal(getSession.mock.callCount(), 0);
    assert.equal((await request({ ...body, offerId: "b".repeat(64) })).status, 409);
    expired = true;
    assert.equal((await request(body)).status, 409);
    expired = false;
    const res = await request(body);
    assert.equal(res.status, 201);
    const result = await res.json();
    assert.equal(result.decision, decision);
    assert.equal(result.discountCents, decision === "accept" ? 200 : 0);
  });
}
