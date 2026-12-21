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
