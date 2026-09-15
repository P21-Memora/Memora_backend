/**
 * Emulator test (not part of `npm test`): proves the Firestore adapter behaves like MemoryStore.
 * Run on a machine with firebase-tools and Java 21+:   npm run test:emulator
 */
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { initializeApp } from "firebase-admin/app";
import { getFirestore, type Firestore } from "firebase-admin/firestore";
import { firestoreStore, toMillis } from "./store.ts";
import { runIdempotent } from "./idempotency.ts";
import { MemoraFailure } from "./failure.ts";
import { handleCall } from "../handle.ts";
import { createConversation } from "../handlers/createConversation.ts";

let db: Firestore;
const uid = `u_${Date.now()}`;
const rid = (n: number) => `0000000${n}-aaaa-4bbb-8ccc-dddddddddddd`;

before(() => {
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST, "run through `npm run test:emulator`");
  initializeApp({ projectId: "demo-memora" });
  db = getFirestore();
});

test("runIdempotent on Firestore: replay, payload mismatch, Date → Timestamp", async () => {
  const store = firestoreStore(db);
  let runs = 0;
  const opts = { uid, requestId: rid(1), type: "saveMemory" as const, payload: { a: 1 } };
  const r1 = await runIdempotent(store, opts, async () => { runs++; return { ok: true }; });
  const r2 = await runIdempotent(store, opts, async () => { runs++; return { ok: true }; });
  assert.deepEqual(r1, r2);
  assert.equal(runs, 1);
  await assert.rejects(runIdempotent(store, { ...opts, payload: { a: 2 } }, async () => ({ ok: true })),
    (e) => e instanceof MemoraFailure && e.code === "requestIdReused");
  const op = (await db.doc(`users/${uid}/operations/${rid(1)}`).get()).data()!;
  assert.equal(op.status, "succeeded");
  assert.equal(typeof toMillis(op.createdAt), "number");
});

test("createConversation end to end on Firestore; two parallel duplicates create one conversation", async () => {
  const deps = { store: firestoreStore(db), now: () => new Date() };
  const call = () => handleCall("createConversation", { operationType: "createConversation" }, deps,
    { uid, data: { requestId: rid(2) } }, createConversation);
  const results = await Promise.allSettled([call(), call()]);
  assert.ok(results.some((r) => r.status === "fulfilled"));
  const again = await call();
  assert.equal(again.conversationId, `${rid(2)}_conversation`);
  const convs = await db.collection(`users/${uid}/conversations`).get();
  assert.equal(convs.size, 1);
});
