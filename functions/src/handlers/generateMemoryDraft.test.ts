import { test } from "node:test";
import assert from "node:assert/strict";
import { draftHasEdits } from "./generateMemoryDraft.ts";

test("draftHasEdits counts reflection edits", () => {
  const s = { title: "t", body: "b", emotions: [], tags: [], reflection: "R", followUpQuestion: null };
  assert.equal(draftHasEdits({ ...s, aiSuggestion: s }), false);
  assert.equal(draftHasEdits({ ...s, reflection: null, aiSuggestion: s }), true);
  assert.equal(draftHasEdits({ ...s, reflection: "Edited", aiSuggestion: s }), true);
});
