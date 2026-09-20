import { test } from "node:test";
import assert from "node:assert/strict";
import { handleCall } from "./handle.ts";
import { createConversation } from "./handlers/createConversation.ts";
import { notImplemented } from "./handlers/notImplemented.ts";
import { MemoryStore } from "./lib/memoryStore.ts";
import { MemoraFailure } from "./lib/failure.ts";
import * as entry from "./contracts/enums.ts";

const rid = "1a1a1a1a-2b2b-4c3c-8d4d-5e5e5e5e5e5e";
const fails = (c: string, reason?: string) => (e: unknown) =>
  e instanceof MemoraFailure && e.code === c && (reason === undefined || e.reason === reason);
const deps = (store = new MemoryStore()) => ({ store, now: () => new Date("2026-10-01T03:30:00Z") });
const spec = { operationType: "createConversation" as const };

test("unauthenticated and invalid requests are rejected before any work", async () => {
  const d = deps();
  await assert.rejects(handleCall("createConversation", spec, d, { uid: undefined, data: { requestId: rid } }, createConversation), fails("unauthenticated"));
  await assert.rejects(handleCall("createConversation", spec, d, { uid: "u1", data: { requestId: "nope" } }, createConversation), fails("invalidArgument"));
  await assert.rejects(handleCall("createConversation", spec, d, { uid: "u1", data: { requestId: rid, uid: "u2" } }, createConversation), fails("invalidArgument"));
  assert.equal(d.store.docs.size, 0);
});

test("createConversation: writes one conversation, uses profile timezone, replays on retry", async () => {
  const store = new MemoryStore(); const d = deps(store);
  store.docs.set("users/u1", { timezone: "America/Toronto" });
  const r1 = await handleCall("createConversation", spec, d, { uid: "u1", data: { requestId: rid } }, createConversation);
  assert.deepEqual(r1, { conversationId: `${rid}_conversation`, startedOn: "2026-09-30" }); // 03:30Z = 23:30 Toronto
  const conv = store.get(`users/u1/conversations/${rid}_conversation`)!;
  assert.equal(conv.status, "active");
  assert.equal(conv.messageRevision, 0);
  const r2 = await handleCall("createConversation", spec, d, { uid: "u1", data: { requestId: rid } }, createConversation);
  assert.deepEqual(r2, r1);
  assert.equal([...store.docs.keys()].filter((k) => k.includes("/conversations/")).length, 1);
  assert.equal(store.get(`users/u1/operations/${rid}`)!.status, "succeeded");
});

test("no profile yet → UTC date", async () => {
  const r = await handleCall("createConversation", spec, deps(), { uid: "u9", data: { requestId: rid } }, createConversation);
  assert.equal(r.startedOn, "2026-10-01");
});

test("a response that breaks the contract never leaves the server", async () => {
  await assert.rejects(handleCall("createConversation", spec, deps(), { uid: "u1", data: { requestId: rid } },
    async () => ({ conversationId: "c1" } as any)), fails("internal", "responseContract"));
});

test("placeholders fail with internal/notImplemented", async () => {
  await assert.rejects(handleCall("setFavorite", { operationType: null }, deps(), { uid: "u1", data: { memoryId: "m1", isFavorite: true } }, notImplemented()), fails("internal", "notImplemented"));
  assert.equal(entry.CALLABLE_NAMES.length, 11);
});

test("index.ts exports exactly the callable names in the contract", async () => {
  const index = await import("./index.ts");
  assert.deepEqual(Object.keys(index).sort(), [...entry.CALLABLE_NAMES].sort());
});
