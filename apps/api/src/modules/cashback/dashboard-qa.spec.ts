import test from "node:test";
import assert from "node:assert/strict";
import { validateCashbackDraft } from "./domain/cashback-draft.js";
test("ZQA28 100 percent is valid and 150 percent fails", () => {
  assert.throws(() => validateCashbackDraft({ earnRateBps: 15000 }), /cashback_rate_out_of_range/);
  assert.equal(validateCashbackDraft({ earnRateBps: 10000 }).earnRateBps, 10000);
});
