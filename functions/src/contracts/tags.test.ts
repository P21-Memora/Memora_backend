import { test } from "node:test";
import assert from "node:assert/strict";
import { canonicalTags, normalizeTag, TAG_LIMITS, tagUsage } from "./tags.ts";
import { MemoryPatch } from "./callables.ts";

test("normalizeTag", () => {
  assert.equal(normalizeTag("#Travel"), "travel");
  assert.equal(normalizeTag("  First Job! "), "first-job");
  assert.equal(normalizeTag("road_trip--2025"), "road-trip-2025");
  assert.equal(normalizeTag("Café"), "café");
  assert.equal(normalizeTag("旅行"), "旅行");
  assert.equal(normalizeTag("हिंदी"), "हिंदी"); // combining marks kept
  assert.equal(normalizeTag("#"), null);
  assert.equal(normalizeTag("!!"), null);
  assert.equal(normalizeTag("a".repeat(40))!.length, TAG_LIMITS.maxTagChars);
  assert.equal(normalizeTag("abcdefghij-abcdefghij-abcdefgh-xyz"), "abcdefghij-abcdefghij-abcdefgh"); // no trailing hyphen after cut
});

test("canonicalTags keeps order and drops duplicates/empties", () => {
  assert.deepEqual(canonicalTags(["Travel", "#travel", "", "family"]), ["travel", "family"]);
});

test("tagUsage counts each memory once, most used first", () => {
  assert.deepEqual(tagUsage([["a", "b", "a"], ["b"], undefined, ["c"]]), [["b", 2], ["a", 1], ["c", 1]]);
});

test("MemoryPatch accepts stored-form tags only", () => {
  assert.equal(MemoryPatch.safeParse({ tags: ["travel", "first-job"] }).success, true);
  assert.equal(MemoryPatch.safeParse({ tags: ["#travel"] }).success, false);
  assert.equal(MemoryPatch.safeParse({ tags: ["Travel"] }).success, false);
  assert.equal(MemoryPatch.safeParse({ tags: ["a", "a"] }).success, false);
  assert.equal(MemoryPatch.safeParse({ tags: ["a", "b", "c", "d", "e", "f"] }).success, false);
});
