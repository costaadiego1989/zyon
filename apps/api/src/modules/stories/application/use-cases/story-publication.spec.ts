import { it } from "node:test";
import assert from "node:assert/strict";
import { storyPublication } from "./story-publication.js";

it("requires a private name on creation and prevents clearing it on edit", () => {
  assert.throws(() => storyPublication({}, true), /story_internal_name_invalid/);
  for (const internalName of ["   ", "s".repeat(161)]) {
    assert.throws(() => storyPublication({ internalName }, false), /story_internal_name_invalid/);
  }
  assert.deepEqual(storyPublication({ internalName: "  Interno ", isPublished: false }, true),
    { internalName: "Interno", isPublished: false });
});
it("leaves publication untouched on partial updates and rejects non-boolean values", () => {
  assert.deepEqual(storyPublication({}, false), {});
  assert.throws(() => storyPublication({ isPublished: "false" as unknown as boolean }, false), /story_publication_invalid/);
});
