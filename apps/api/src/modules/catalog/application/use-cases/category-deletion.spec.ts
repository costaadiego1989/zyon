import assert from "node:assert/strict";
import { test } from "node:test";
import { deletionImpact, transferDestination } from "./category-deletion.js";

const tree = [
  { id: "parent", parentId: null }, { id: "child", parentId: "parent" },
  { id: "grandchild", parentId: "child" }, { id: "other", parentId: null },
];
const products = [{ id: "product" }];
const impact = deletionImpact("parent", [{ id: "child" }], products);
test("a populated category requires a confirmed destination outside the entire subtree", () => {
  for (const destination_id of [undefined, "parent", "child", "grandchild", "foreign"]) {
    assert.throws(() => transferDestination("parent", tree, products, { destination_id, impact }), /destination_invalid/);
  }
  assert.equal(transferDestination("parent", tree, products, { destination_id: "other", impact }), "other");
  assert.equal(transferDestination("other", tree, []), null);
});
test("unconfirmed changes or replacement with the same count require confirmation", () => {
  assert.throws(() => transferDestination("parent", tree, products), /impact_changed/);
  assert.throws(() => transferDestination("parent", tree, [{ id: "new" }], { destination_id: "other", impact }), /impact_changed/);
});
