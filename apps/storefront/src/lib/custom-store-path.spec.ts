import test from "node:test";
import assert from "node:assert/strict";
import { customStorePath } from "./custom-store-path.js";

test("root and foreign store links converge on the verified merchant without a redirect loop", () => {
  for (const path of ["/", "/store/demo", "/store", "/store/athom-technologies"]) {
    assert.equal(customStorePath(path, "athom-technologies"), "/store/athom-technologies");
  }
});
test("policy links retain their suffix and invalid store identifiers cannot produce a URL", () => {
  for (const path of ["/politicas", "/store/demo/politicas", "/store/athom/politicas"]) {
    assert.equal(customStorePath(path, "athom"), "/store/athom/politicas");
  }
  for (const slug of ["", null, undefined, "../demo", "a/b"]) assert.equal(customStorePath("/", slug), null);
});
