import { test } from "node:test";
import assert from "node:assert/strict";
import * as S from "./storage.ts";

const id = (n: number) => `0000000${n}-aaaa-4bbb-8ccc-dddddddddddd`;

test("paths are derived from uid + id", () => {
  assert.equal(S.storagePaths.photo("u1", id(1)), `users/u1/photos/${id(1)}.jpg`);
  assert.equal(S.storagePaths.thumb("u1", id(1)), `users/u1/thumbs/${id(1)}.jpg`);
});

test("photo id format", () => {
  assert.ok(S.isValidPhotoId(id(1)));
  for (const bad of [id(1).toUpperCase(), "../x", `${id(1)}.jpg`, "", 5]) assert.ok(!S.isValidPhotoId(bad), String(bad));
});

test("validatePhotoIds", () => {
  assert.deepEqual(S.validatePhotoIds([id(1), id(2)], 4), { ok: true, ids: [id(1), id(2)] });
  assert.deepEqual(S.validatePhotoIds("x", 4), { ok: false, reason: "notAList" });
  assert.deepEqual(S.validatePhotoIds([id(1), "users/u2/photos/x.jpg"], 4), { ok: false, reason: "badId" });
  assert.deepEqual(S.validatePhotoIds([id(1), id(1)], 4), { ok: false, reason: "duplicate" });
  assert.deepEqual(S.validatePhotoIds([1, 2, 3, 4, 5].map(id), 4), { ok: false, reason: "tooMany" });
});

test("unreferencedPhotoIds keeps photos still used by the conversation", () => {
  // memory had photos 1 (from chat) and 2 (added in Edit Memory); chat messages still reference 1
  assert.deepEqual(S.unreferencedPhotoIds([id(1), id(2)], [[id(1)], []]), [id(2)]);
});
