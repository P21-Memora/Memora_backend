import { test } from "node:test";
import assert from "node:assert/strict";
import { MemoryStore } from "./memoryStore.ts";
import { runIdempotent, payloadHash, derivedId } from "./idempotency.ts";
import { acquireDocLease, isLeaseFree, releaseDocLeaseIfHeld, LEASE_MS } from "./lease.ts";
import { MemoraFailure } from "./failure.ts";

const uid = "u1";
const rid = "1a1a1a1a-2b2b-4c3c-8d4d-5e5e5e5e5e5e";
const opPath = `users/${uid}/operations/${rid}`;
const clock = (start = Date.parse("2026-10-01T12:00:00Z")) => {
  let t = start;
  return { now: () => new Date(t), advance: (ms: number) => void (t += ms) };
};
const code = (c: string) => (e: unknown) => e instanceof MemoraFailure && e.code === c;

/** Work that "creates a message" with a derived ID and completes atomically. */
const sendWork = (store: MemoryStore, runs: { n: number }) => async (ctx: any) => {
  runs.n++;
  const msgPath = `users/${uid}/conversations/c1/messages/${derivedId(ctx.requestId, "user")}`;
  const result = { messageId: derivedId(ctx.requestId, "user") };
  await store.runTransaction(async (tx) => {
    await ctx.complete(tx, result);
    tx.set(msgPath, { text: "hi" });
  });
  return result;
};

test("payload hash ignores key order and requestId", () => {
  assert.equal(payloadHash("sendMessage", { a: 1, b: [1, { c: 2, d: 3 }] }),
               payloadHash("sendMessage", { b: [1, { d: 3, c: 2 }], a: 1, requestId: "x" }));
  assert.notEqual(payloadHash("sendMessage", { a: 1 }), payloadHash("saveMemory", { a: 1 }));
});

test("second call with same requestId replays the result without re-running", async () => {
  const store = new MemoryStore(); const runs = { n: 0 };
  const opts = { uid, requestId: rid, type: "sendMessage" as const, payload: { text: "hi" } };
  const r1 = await runIdempotent(store, opts, sendWork(store, runs));
  const r2 = await runIdempotent(store, opts, sendWork(store, runs));
  assert.deepEqual(r1, r2);
  assert.equal(runs.n, 1);
  assert.equal(store.get(opPath)!.status, "succeeded");
});

test("same requestId with a different payload is rejected", async () => {
  const store = new MemoryStore(); const runs = { n: 0 };
  await runIdempotent(store, { uid, requestId: rid, type: "sendMessage", payload: { text: "hi" } }, sendWork(store, runs));
  await assert.rejects(runIdempotent(store, { uid, requestId: rid, type: "sendMessage", payload: { text: "bye" } }, sendWork(store, runs)), code("requestIdReused"));
});

test("concurrent duplicate gets operationInProgress", async () => {
  const store = new MemoryStore();
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const opts = { uid, requestId: rid, type: "sendMessage" as const, payload: {} };
  const first = runIdempotent(store, opts, async () => { await gate; return { ok: true }; });
  await new Promise((r) => setTimeout(r, 5));
  await assert.rejects(runIdempotent(store, opts, async () => ({ ok: true })), code("operationInProgress"));
  release();
  assert.deepEqual(await first, { ok: true });
});

test("failure is recorded; retry with same requestId runs again as attempt 2", async () => {
  const store = new MemoryStore();
  const opts = { uid, requestId: rid, type: "sendMessage" as const, payload: {} };
  await assert.rejects(runIdempotent(store, opts, async () => { throw new MemoraFailure("aiUnavailable"); }), code("aiUnavailable"));
  assert.equal(store.get(opPath)!.status, "failed");
  assert.equal(store.get(opPath)!.safeErrorCode, "aiUnavailable");
  const attempts: number[] = [];
  const r = await runIdempotent(store, opts, async (ctx) => { attempts.push(ctx.attempt); return { ok: true }; });
  assert.deepEqual(r, { ok: true });
  assert.deepEqual(attempts, [2]);
});

test("non-Memora errors are recorded as internal", async () => {
  const store = new MemoryStore();
  await assert.rejects(runIdempotent(store, { uid, requestId: rid, type: "saveMemory", payload: {} }, async () => { throw new Error("boom"); }));
  assert.equal(store.get(opPath)!.safeErrorCode, "internal");
});

test("crashed attempt: lease expiry allows takeover, and the stale attempt cannot complete", async () => {
  const store = new MemoryStore(); const c = clock();
  const opts = { uid, requestId: rid, type: "generateMemoryDraft" as const, payload: {}, now: c.now, leaseMs: 1000 };
  let staleCtx: any;
  let unblock!: () => void;
  const stale = runIdempotent(store, opts, async (ctx) => { staleCtx = ctx; await new Promise<void>((r) => (unblock = r)); return { v: 1 }; });
  await new Promise((r) => setTimeout(r, 5));
  c.advance(1001); // lease expired
  const fresh = await runIdempotent(store, opts, async (ctx) => ({ v: ctx.attempt }));
  assert.deepEqual(fresh, { v: 2 });
  unblock();
  await assert.rejects(stale, code("operationInProgress")); // its complete() is refused
  assert.deepEqual(store.get(opPath)!.result, { v: 2 });
  assert.equal(staleCtx.attempt, 1);
});

test("invalid requestId format", async () => {
  await assert.rejects(runIdempotent(new MemoryStore(), { uid, requestId: "abc", type: "deleteMemory", payload: {} }, async () => ({})), code("invalidArgument"));
});

test("doc lease: acquire, block others, re-entrant, expiry, owner-only release", async () => {
  const store = new MemoryStore(); const c = clock();
  const conv = `users/${uid}/conversations/c1`;
  store.docs.set(conv, { replyLease: null });
  const take = (op: string) => store.runTransaction((tx) => acquireDocLease(tx, conv, "replyLease", op, c.now(), LEASE_MS.reply, "replyInProgress"));
  await take("opA");
  await assert.rejects(take("opB"), code("replyInProgress"));
  await take("opA"); // retry of the same request
  // only the holder can release
  await store.runTransaction(async (tx) => { const d = await tx.get(conv); assert.equal(releaseDocLeaseIfHeld(tx, conv, d, "replyLease", "opB"), false); });
  c.advance(LEASE_MS.reply + 1);
  await take("opB"); // expired → recoverable
  await store.runTransaction(async (tx) => { const d = await tx.get(conv); assert.equal(releaseDocLeaseIfHeld(tx, conv, d, "replyLease", "opB"), true); });
  assert.equal(store.get(conv)!.replyLease, null);
  assert.equal(isLeaseFree(null, "x", c.now()), true);
});

test("lease on a missing doc is notFound", async () => {
  const store = new MemoryStore();
  await assert.rejects(store.runTransaction((tx) => acquireDocLease(tx, "users/u1/conversations/nope", "replyLease", "op", new Date(), 1000, "replyInProgress")), code("notFound"));
});
