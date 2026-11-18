import { test } from "node:test";
import assert from "node:assert/strict";
import { handleCall } from "../handle.ts";
import { MemoryStore } from "../lib/memoryStore.ts";
import type { PhotoStore } from "../lib/photos.ts";
import { MemoraFailure } from "../lib/failure.ts";
import { updateProfile } from "./profile.ts";

const A1 = "aaaaaaaa-aaaa-4aaa-8aaa-000000000001";
const A2 = "aaaaaaaa-aaaa-4aaa-8aaa-000000000002";

function setup(existing: string[]) {
  const objects = new Set(existing.map((id) => `users/u1/avatar/${id}.jpg`));
  const deleted: string[] = [];
  const photos: PhotoStore = {
    info: async (p) => (objects.has(p) ? { conversationId: null, contentType: "image/jpeg" } : null),
    download: async () => Buffer.from(""),
    delete: async (p) => { deleted.push(p); objects.delete(p); },
  };
  const store = new MemoryStore();
  const deps = { store, now: () => new Date("2026-11-18T12:00:00Z"), photos };
  const call = (data: unknown) => handleCall("updateProfile", { operationType: null }, deps, { uid: "u1", data }, updateProfile);
  return { store, deleted, call };
}

test("updateProfile rejects an avatar that was not uploaded", async () => {
  const { call } = setup([]);
  await assert.rejects(call({ avatarPhotoId: A1 }), (e: unknown) => e instanceof MemoraFailure && e.code === "photoInvalid");
});

test("updateProfile sets a new avatar and deletes the previous one", async () => {
  const { store, deleted, call } = setup([A1, A2]);
  await call({ avatarPhotoId: A1 });
  assert.equal(store.get("users/u1")?.avatarPhotoId, A1);
  assert.deepEqual(deleted, []);
  await call({ avatarPhotoId: A2 });
  assert.equal(store.get("users/u1")?.avatarPhotoId, A2);
  assert.deepEqual(deleted, [`users/u1/avatar/${A1}.jpg`]);
});

test("updateProfile with avatarPhotoId null returns to the default and deletes the old file", async () => {
  const { store, deleted, call } = setup([A1]);
  await call({ avatarPhotoId: A1 });
  await call({ avatarPhotoId: null });
  assert.equal(store.get("users/u1")?.avatarPhotoId, null);
  assert.deepEqual(deleted, [`users/u1/avatar/${A1}.jpg`]);
});

test("updateProfile with the same avatar again deletes nothing", async () => {
  const { deleted, call } = setup([A1]);
  await call({ avatarPhotoId: A1 });
  await call({ avatarPhotoId: A1 });
  assert.deepEqual(deleted, []);
});
