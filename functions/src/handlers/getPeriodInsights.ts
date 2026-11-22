/**
 * getPeriodInsights — Insights for a week, a year or all time (months: getMonthlyInsights).
 * Spec: 01-data-model.md (periodInsights), 08-ai-schemas.md.
 *
 *   1. Read the period's kept memories (and the previous period's, for the comparison) and
 *      compute counts in code plus a fingerprint of the evidence (content of those memories).
 *   2. Reuse the narrative when its fingerprint, prompt version and model still match.
 *   3. Otherwise clear it, take the generation lease, call OpenAI outside any transaction,
 *      validate, and publish the narrative stamped with the fingerprint it was written from.
 * Memory writes don't touch periodInsights: a changed memory changes the fingerprint, which the
 * next call (the app calls on open and after every archive change) detects.
 * AI failures are recorded on the doc (status `failed`) and returned, not thrown.
 */
import { createHash } from "node:crypto";
import type { Emotion, InsightsStatus } from "../contracts/enums.ts";
import { DATA_SCHEMA_VERSION, paths, type PeriodInsightsDoc, type Write } from "../contracts/model.ts";
import { periodLabel, resolvePeriod, type DateRange, type Period } from "../contracts/periods.ts";
import { modelConfig, PROMPT_VERSIONS } from "../ai/config.ts";
import {
  buildInsightsInput, INSIGHTS_INSTRUCTIONS, INSIGHTS_JSON_SCHEMA, INSIGHTS_LIMITS, INSIGHTS_SCHEMA_NAME,
  InsightsOutput, validateInsights, type InsightsInputMemory,
} from "../ai/monthlyInsights.ts";
import { callStructured } from "../ai/structured.ts";
import type { Handler } from "../handle.ts";
import { failureCodeOf, MemoraFailure } from "../lib/failure.ts";
import { isLeaseFree, LEASE_MS } from "../lib/lease.ts";
import type { DocData, TxStore } from "../lib/store.ts";
import { computeCounts, sameCounts } from "./getMonthlyInsights.ts";

/** Kept memories in a date range (all of them when range is null), newest first. */
export async function savedMemoriesIn(store: TxStore, uid: string, range: DateRange | null): Promise<InsightsInputMemory[]> {
  const rows = await store.list(paths.memories(uid), {
    where: [["status", "saved"]],
    // A range needs orderBy on the same field (descending) to use the (status, experienceDate DESC) index.
    ...(range ? { range: ["experienceDate", { gte: range.start, lte: range.end }] as [string, { gte: string; lte: string }],
      orderBy: "experienceDate", direction: "desc" as const } : {}),
  });
  return rows
    .map((r) => ({
      id: r.id,
      experienceDate: r.data.experienceDate as string,
      title: r.data.title as string,
      body: r.data.body as string,
      emotions: (r.data.emotions as Emotion[]) ?? [],
      tags: (r.data.tags as string[]) ?? [],
    }))
    .sort((a, b) => (a.experienceDate < b.experienceDate ? 1 : a.experienceDate > b.experienceDate ? -1 : a.id < b.id ? 1 : -1));
}

/** Changes whenever a kept memory in either period is added, removed, or its evidence fields change. */
export function evidenceFingerprint(current: readonly InsightsInputMemory[], previous: readonly InsightsInputMemory[]): string {
  const rows = (list: readonly InsightsInputMemory[]) =>
    [...list].sort((a, b) => (a.id < b.id ? -1 : 1))
      .map((m) => [m.id, m.experienceDate, m.title, m.body, m.emotions, m.tags]);
  return createHash("sha256").update(JSON.stringify({ c: rows(current), p: rows(previous) })).digest("hex");
}

function emptyDoc(p: Period, t: Date): Write<PeriodInsightsDoc> {
  return {
    schemaVersion: DATA_SCHEMA_VERSION, kind: p.kind, start: p.range?.start ?? null, end: p.range?.end ?? null,
    generationStatus: "outdated", generationLease: null, fingerprint: null, promptVersion: null, modelId: null,
    generatedAt: null, counts: null, narrative: null, failureCode: null, updatedAt: t,
  };
}

type Plan =
  | { kind: "done"; status: InsightsStatus }
  | { kind: "generate" };

export const getPeriodInsights: Handler<"getPeriodInsights"> = async ({ uid, request, store, now, op }) => {
  const rid = request.requestId;
  const period = resolvePeriod(request.kind, request.start);
  const docPath = paths.periodInsights(uid, period.docId);
  const config = modelConfig("periodInsights");
  const promptVersion = PROMPT_VERSIONS.periodInsights;
  const respond = (generationStatus: InsightsStatus) => ({ kind: request.kind, start: request.start, generationStatus });

  // ── 1. Evidence, counts, fingerprint ────────────────────────────────────────
  const memories = await savedMemoriesIn(store, uid, period.range);
  const min = INSIGHTS_LIMITS.minMemoriesForComparison;
  let previous: InsightsInputMemory[] = [];
  if (period.previous && memories.length >= min) {
    const prev = await savedMemoriesIn(store, uid, period.previous);
    if (prev.length >= min) previous = prev;
  }
  const counts = computeCounts(memories, 0);
  const fingerprint = evidenceFingerprint(memories, previous);

  // ── 2. Cache decision ───────────────────────────────────────────────────────
  const plan = await store.runTransaction(async (tx): Promise<Plan> => {
    const profile = await tx.get(paths.user(uid));
    const doc = await tx.get(docPath);
    if (profile?.onboardingState !== "completed") throw new MemoraFailure("onboardingIncomplete");
    const t = now();
    const base: DocData = doc ? {} : { ...emptyDoc(period, t) };
    const countsChanged = !doc?.counts || !sameCounts(doc.counts as DocData, counts);
    const write = (patch: DocData) => {
      if (doc) tx.update(docPath, { ...base, counts, ...patch, updatedAt: t });
      else tx.set(docPath, { ...base, counts, ...patch, updatedAt: t });
    };

    if (memories.length === 0) {
      if (!doc || countsChanged || doc.narrative != null || doc.generationStatus !== "ready")
        write({ generationStatus: "ready", narrative: null, failureCode: null, fingerprint: null,
          promptVersion: null, modelId: null, generatedAt: null });
      return { kind: "done", status: "ready" };
    }
    const valid = doc?.narrative != null && doc.fingerprint === fingerprint
      && doc.promptVersion === promptVersion && doc.modelId === config.model;
    if (valid) {
      if (countsChanged || doc?.generationStatus !== "ready") write({ generationStatus: "ready", failureCode: null });
      return { kind: "done", status: "ready" };
    }
    if (doc?.generationStatus === "generating" && !isLeaseFree(doc.generationLease, rid, t)) {
      if (countsChanged) write({});
      return { kind: "done", status: "generating" };
    }
    // Old text no longer matches the memories: clear it while the new one is written.
    write({
      generationStatus: "generating", failureCode: null, narrative: null, fingerprint: null,
      promptVersion: null, modelId: null, generatedAt: null,
      generationLease: { operationId: rid, expiresAt: new Date(t.getTime() + LEASE_MS.insights) },
    });
    return { kind: "generate" };
  });
  if (plan.kind === "done") return respond(plan.status);

  // ── 3. Generate outside any transaction ─────────────────────────────────────
  let narrative;
  try {
    const dates = memories.map((m) => m.experienceDate).sort();
    const input = buildInsightsInput({
      period: periodLabel(period, dates[0], dates[dates.length - 1]),
      counts,
      memories,
      previous: previous.length ? { counts: computeCounts(previous, 0), memories: previous } : null,
    });
    const out = await callStructured({
      config, instructions: INSIGHTS_INSTRUCTIONS, inputText: input.text,
      schemaName: INSIGHTS_SCHEMA_NAME, schema: INSIGHTS_JSON_SCHEMA,
    }, InsightsOutput, "INSIGHTS");
    narrative = validateInsights(out, input.ctx);
  } catch (e) {
    const code = failureCodeOf(e);
    return store.runTransaction(async (tx) => {
      const doc = await tx.get(docPath);
      const result = respond("failed");
      await op!.complete(tx, result);
      if ((doc?.generationLease as { operationId?: string } | null)?.operationId === rid)
        tx.update(docPath, { generationStatus: "failed", failureCode: code, generationLease: null, updatedAt: now() });
      return result;
    });
  }

  // ── Publish, stamped with the evidence it was written from ──────────────────
  return store.runTransaction(async (tx) => {
    const doc = await tx.get(docPath);
    const t = now();
    const ours = (doc?.generationLease as { operationId?: string } | null)?.operationId === rid;
    const result = respond(ours ? "ready" : ((doc?.generationStatus as InsightsStatus) ?? "outdated"));
    await op!.complete(tx, result);
    if (ours) {
      tx.update(docPath, {
        generationStatus: "ready", generationLease: null, failureCode: null, narrative,
        fingerprint, promptVersion, modelId: config.model, generatedAt: t, updatedAt: t,
      });
    }
    return result;
  });
};
