import { test } from "node:test";
import assert from "node:assert/strict";
import { handleCall } from "../handle.ts";
import { MemoryStore } from "../lib/memoryStore.ts";
import type { PhotoStore } from "../lib/photos.ts";
import { MemoraFailure } from "../lib/failure.ts";
import { completeOnboarding, updateProfile } from "./profile.ts";
import { USER_AGREEMENT_VERSION } from "../contracts/agreement.ts";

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

test("accepting the User Agreement stores version and time once", async () => {
  const { store, call } = setup([]);
  await call({ acceptedAgreementVersion: USER_AGREEMENT_VERSION });
  const p = store.docs.get("users/u1")!;
  assert.equal(p.acceptedAgreementVersion, USER_AGREEMENT_VERSION);
  assert.deepEqual(p.agreementAcceptedAt, new Date("2026-11-18T12:00:00Z"));
  assert.equal(p.onboardingState, "notStarted");
  await assert.rejects(call({ acceptedAgreementVersion: "2000-01-01" }), (e: unknown) => e instanceof MemoraFailure && e.code === "invalidArgument");
});

test("completeOnboarding requires the current agreement for new users", async () => {
  const { store, call } = setup([]);
  const deps = { store, now: () => new Date("2026-11-18T12:00:00Z") };
  const finish = () => handleCall("completeOnboarding", { operationType: null }, deps as any, { uid: "u1", data: {
    goals: ["rememberMoments"], responseStyle: "briefDirect", timezone: "America/Toronto",
  } }, completeOnboarding);
  await assert.rejects(finish(), (e: unknown) => e instanceof MemoraFailure && e.reason === "agreementNotAccepted");
  await call({ acceptedAgreementVersion: USER_AGREEMENT_VERSION });
  await finish();
  assert.equal(store.docs.get("users/u1")!.onboardingState, "completed");
});

test("profile writes remove demographic answers left from older profiles", async () => {
  const { store, call } = setup([]);
  store.docs.set("users/u1", { onboardingState: "completed", displayName: "A", demographics: { ageRange: "age25to34" } });
  await call({ displayName: "B" });
  const p = store.docs.get("users/u1")!;
  assert.equal(p.displayName, "B");
  assert.equal("demographics" in p, false);
});
