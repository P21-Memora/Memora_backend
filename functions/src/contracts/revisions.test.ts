import { test } from "node:test";
import assert from "node:assert/strict";
import * as R from "./revisions.ts";
import type { MemorySnapshot } from "./revisions.ts";

const base: MemorySnapshot = {
  status: "saved", title: "T", body: "B", emotions: ["proud", "anxious"], tags: ["career"],
  experienceDate: "2026-09-12", photoIds: [], reflection: null, isFavorite: false,
};
const draft: MemorySnapshot = { ...base, status: "draft" };
const none = { bumpEvidenceMonths: [], clearNarrativeMonths: [] };

test("canonicalize dedupes and uses enum order", () => {
  assert.deepEqual(R.canonicalEmotions(["anxious", "proud", "anxious"]), ["proud", "anxious"]);
});

test("draft staleness", () => {
  assert.equal(R.isDraftStale(4, 4), false);
  assert.equal(R.isDraftStale(4, 6), true);
});

test("draft lifecycle does not touch Insights", () => {
  assert.deepEqual(R.revisionEffects(null, draft), { bumpMemoryRevision: false, ...none });
  assert.deepEqual(R.revisionEffects(draft, { ...draft, body: "regenerated" }), { bumpMemoryRevision: true, ...none });
  assert.deepEqual(R.revisionEffects(draft, { ...draft, status: "discarded" }), { bumpMemoryRevision: true, ...none });
});

test("keep a draft → M and M+1", () => {
  assert.deepEqual(R.revisionEffects(draft, base), {
    bumpMemoryRevision: true, bumpEvidenceMonths: ["2026-09"], clearNarrativeMonths: ["2026-09", "2026-10"],
  });
});

test("favorite changes nothing", () => {
  assert.deepEqual(R.revisionEffects(base, { ...base, isFavorite: true }), { bumpMemoryRevision: false, ...none });
});

test("reflection edit bumps memory revision only, never Insights evidence", () => {
  assert.deepEqual(R.revisionEffects(base, { ...base, reflection: "Edited." }), { bumpMemoryRevision: true, ...none });
});

test("photo edit bumps memory revision only", () => {
  assert.deepEqual(R.revisionEffects(base, { ...base, photoIds: ["p1"] }), { bumpMemoryRevision: true, ...none });
});

test("classification edit on saved memory → M, M+1", () => {
  const r = R.revisionEffects(base, { ...base, tags: ["career", "growth"] });
  assert.deepEqual(r.bumpEvidenceMonths, ["2026-09"]);
  assert.deepEqual(r.clearNarrativeMonths, ["2026-09", "2026-10"]);
});

test("date move across months → both months and their M+1", () => {
  const r = R.revisionEffects(base, { ...base, experienceDate: "2026-11-02" });
  assert.deepEqual(r.bumpEvidenceMonths, ["2026-09", "2026-11"]);
  assert.deepEqual(r.clearNarrativeMonths, ["2026-09", "2026-10", "2026-11", "2026-12"]);
});

test("delete saved memory", () => {
  assert.deepEqual(R.revisionEffects(base, null), {
    bumpMemoryRevision: false, bumpEvidenceMonths: ["2026-09"], clearNarrativeMonths: ["2026-09", "2026-10"],
  });
});

test("cache validity", () => {
  const stamp = { sourceRevision: 3, previousMonthRevision: 1, promptVersion: "insights-v1", modelId: "m" };
  const now = { evidenceRevision: 3, previousMonthEvidenceRevision: 1, promptVersion: "insights-v1", modelId: "m" };
  assert.equal(R.isInsightsCacheValid(stamp, now), true);
  assert.equal(R.isInsightsCacheValid(stamp, { ...now, evidenceRevision: 4 }), false);
  assert.equal(R.isInsightsCacheValid(stamp, { ...now, previousMonthEvidenceRevision: 2 }), false);
  assert.equal(R.isInsightsCacheValid(stamp, { ...now, promptVersion: "insights-v2" }), false);
  assert.deepEqual(R.insightsDependencies("2026-01"), ["2026-01", "2025-12"]);
});
