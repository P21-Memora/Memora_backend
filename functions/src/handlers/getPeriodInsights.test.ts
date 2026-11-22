import { test } from "node:test";
import assert from "node:assert/strict";
import { resolvePeriod } from "../contracts/periods.ts";
import { evenSample } from "../ai/monthlyInsights.ts";
import { MemoryStore } from "../lib/memoryStore.ts";
import { PROMPT_VERSIONS } from "../ai/config.ts";
import { evidenceFingerprint, getPeriodInsights, savedMemoriesIn } from "./getPeriodInsights.ts";

process.env.INSIGHTS_MODEL ??= "test-model";
const uid = "u1";
const now = () => new Date("2026-11-21T12:00:00Z");

function seed() {
  const store = new MemoryStore();
  store.docs.set(`users/${uid}`, { onboardingState: "completed" });
  const mem = (id: string, date: string, status = "saved", tags: string[] = []) =>
    store.docs.set(`users/${uid}/memories/${id}`, {
      status, experienceDate: date, title: `t${id}`, body: "b", emotions: ["calm"], tags, revision: 1,
    });
  mem("a", "2026-11-16", "saved", ["travel"]);
  mem("b", "2026-11-22", "saved", ["travel", "family"]);
  mem("c", "2026-11-23");
  mem("d", "2025-06-01");
  mem("e", "2026-11-18", "draft");
  return store;
}

const call = (store: MemoryStore, kind: "week" | "year" | "all", start: string | null) =>
  getPeriodInsights({ uid, request: { requestId: "11111111-1111-4111-8111-111111111111", kind, start }, store, now, op: null } as any);

test("resolvePeriod", () => {
  const w = resolvePeriod("week", "2026-11-16");
  assert.deepEqual(w.range, { start: "2026-11-16", end: "2026-11-22" });
  assert.deepEqual(w.previous, { start: "2026-11-09", end: "2026-11-15" });
  assert.equal(w.docId, "week-2026-11-16");
  const y = resolvePeriod("year", "2026-01-01");
  assert.deepEqual(y.range, { start: "2026-01-01", end: "2026-12-31" });
  assert.equal(y.previous!.start, "2025-01-01");
  assert.equal(resolvePeriod("all", null).range, null);
  assert.throws(() => resolvePeriod("year", "2026-02-01"));
});

test("savedMemoriesIn filters by status and range, newest first", async () => {
  const store = seed();
  const week = await savedMemoriesIn(store, uid, { start: "2026-11-16", end: "2026-11-22" });
  assert.deepEqual(week.map((m) => m.id), ["b", "a"]);
  assert.deepEqual((await savedMemoriesIn(store, uid, null)).map((m) => m.id), ["c", "b", "a", "d"]);
});

test("fingerprint changes with evidence only", () => {
  const m = { id: "a", experienceDate: "2026-11-16", title: "t", body: "b", emotions: [] as any, tags: ["x"] };
  const f = evidenceFingerprint([m], []);
  assert.equal(evidenceFingerprint([{ ...m }], []), f);
  assert.notEqual(evidenceFingerprint([{ ...m, tags: ["y"] }], []), f);
  assert.notEqual(evidenceFingerprint([m], [m]), f);
});

test("evenSample keeps first and last", () => {
  assert.deepEqual(evenSample([1, 2, 3], 5), [1, 2, 3]);
  assert.deepEqual(evenSample([0, 1, 2, 3, 4, 5, 6, 7, 8], 3), [0, 4, 8]);
});

test("empty period is ready with zero counts", async () => {
  const store = seed();
  const r = await call(store, "week", "2026-01-05");
  assert.equal(r.generationStatus, "ready");
  const doc = store.docs.get(`users/${uid}/periodInsights/week-2026-01-05`)!;
  assert.equal((doc.counts as any).savedMemoryCount, 0);
  assert.equal(doc.narrative, null);
  assert.equal(doc.start, "2026-01-05");
  assert.equal(doc.end, "2026-01-11");
});

test("valid cached narrative is reused and counts refreshed", async () => {
  const store = seed();
  const memories = await savedMemoriesIn(store, uid, { start: "2026-11-16", end: "2026-11-22" });
  store.docs.set(`users/${uid}/periodInsights/week-2026-11-16`, {
    generationStatus: "ready", generationLease: null, narrative: { summaryTitle: "x" },
    fingerprint: evidenceFingerprint(memories, []), promptVersion: PROMPT_VERSIONS.periodInsights,
    modelId: process.env.INSIGHTS_MODEL, counts: null,
  });
  const r = await call(store, "week", "2026-11-16");
  assert.equal(r.generationStatus, "ready");
  const doc = store.docs.get(`users/${uid}/periodInsights/week-2026-11-16`)!;
  assert.deepEqual((doc.counts as any).tags, { travel: 2, family: 1 });
  assert.equal((doc.counts as any).savedMemoryCount, 2);
  assert.deepEqual(doc.narrative, { summaryTitle: "x" });
});

test("a busy lease is respected; stale narrative is not reused", async () => {
  const store = seed();
  store.docs.set(`users/${uid}/periodInsights/all`, {
    generationStatus: "generating",
    generationLease: { operationId: "other", expiresAt: new Date("2026-11-21T12:01:00Z") },
    narrative: null, fingerprint: null, counts: null,
  });
  const r = await call(store, "all", null);
  assert.equal(r.generationStatus, "generating");
  assert.equal((store.docs.get(`users/${uid}/periodInsights/all`)!.counts as any).savedMemoryCount, 4);
});
