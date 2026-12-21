import test from "node:test";
import assert from "node:assert/strict";
import { http } from "./conversion-http.js";
import { ConversionExposureController } from "../presentation/http/conversion-exposure.controller.js";

test("T33-exposure requires current authorized session and exact live offer", async (t) => {
  const action = {
    kind: "coupon" as const,
    offerId: "a".repeat(64),
    code: "ABC",
    benefit: "10%",
    revision: "0",
  };
  const { request, db, scope, session_id, claims } = await http(
    t,
    ConversionExposureController,
    () => ({ strategy: "ticket", action }),
    "/exposure"
  );
  const body = { session_id, offerId: action.offerId, revision: "0" };
  assert.equal((await request({ ...body, offerId: "b".repeat(64) })).status, 409);
  assert.equal((await request({ ...body, revision: "1" })).status, 409);
  assert.equal((await request({ ...body, strategy: "savings" })).status, 400);
  assert.equal((await request(body, { ...claims, scopes: ["checkout:start"] })).status, 403);
  assert.equal((await request(body, { ...claims, merchantId: "another" })).status, 401);
  assert.equal(await db.checkoutEvent.count({ where: scope }), 0);
  for (let i = 0; i < 2; i++) assert.equal((await request(body)).status, 204);
  const rows = await db.checkoutEvent.findMany({ where: scope });
  assert.deepEqual(
    rows.map((r) => r.metadata),
    [{ channel: "storefront", feature: "coupon", strategy: "ticket", stage: "cart", offerId: action.offerId }]
  );
});
