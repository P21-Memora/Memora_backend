/**
 * getMonthlyInsights (items 39–41, 47). Spec: 05-revisions.md §3, 08-ai-schemas.md.
 *   1. Counts in code from SAVED memories of month M, stamped with M's evidenceRevision.
 *   2. Reuse the cached narrative when isInsightsCacheValid (M rev, M-1 rev, prompt, model).
 *   3. Otherwise take generationLease → OpenAI outside any transaction → validateInsights →
 *      publish only if the revisions still match (else leave `outdated`).
 * AI failures are recorded on the doc (status `failed` + failureCode) and returned, not thrown,
 * so the app shows counts plus a Retry.
 */
import { EMOTIONS, type Emotion, type InsightsStatus } from "../contracts/enums.ts";
import { tagUsage } from "../contracts/tags.ts";
import { previousMonth, type MonthKey } from "../contracts/dates.ts";
import { DATA_SCHEMA_VERSION, paths, type InsightsCounts, type MonthlyInsightsDoc, type Write } from "../contracts/model.ts";
import { isInsightsCacheValid } from "../contracts/revisions.ts";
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

/** Item 39: counts are computed here, never by the model. Emotion zeros included; tags only when used. */
export function computeCounts(memories: readonly InsightsInputMemory[], sourceRevision: number): InsightsCounts {
  const emotions = Object.fromEntries(EMOTIONS.map((e) => [e, 0])) as Record<Emotion, number>;
  for (const m of memories) for (const e of new Set(m.emotions)) emotions[e] += 1;
  const tags = Object.fromEntries(tagUsage(memories.map((m) => m.tags)));
  return { sourceRevision, savedMemoryCount: memories.length, emotions, tags };
}

async function savedMemoriesOf(store: TxStore, uid: string, month: MonthKey): Promise<InsightsInputMemory[]> {
  const rows = await store.list(paths.memories(uid), { where: [["status", "saved"], ["experienceMonth", month]] });
  return rows
    .map((r) => ({
      id: r.id,
      experienceDate: r.data.experienceDate as string,
      title: r.data.title as string,
      body: r.data.body as string,
      emotions: (r.data.emotions as Emotion[]) ?? [],
      tags: (r.data.tags as string[]) ?? [],
    }))
    .sort((a, b) => (a.experienceDate < b.experienceDate ? 1 : a.experienceDate > b.experienceDate ? -1 : 0));
}

const rev = (d: DocData | undefined) => ((d?.evidenceRevision as number) ?? 0);

/** Key-order-insensitive (Firestore doesn't keep map key order). */
const sorted = (rec: unknown) => JSON.stringify(Object.entries((rec as Record<string, number>) ?? {}).sort(([a], [b]) => (a < b ? -1 : 1)));
export function sameCounts(stored: DocData, c: InsightsCounts): boolean {
  return stored.sourceRevision === c.sourceRevision && stored.savedMemoryCount === c.savedMemoryCount
    && stored.tags !== undefined && sorted(stored.emotions) === sorted(c.emotions) && sorted(stored.tags) === sorted(c.tags);
}

function emptyDoc(month: MonthKey, t: Date): Write<MonthlyInsightsDoc> {
  return {
    schemaVersion: DATA_SCHEMA_VERSION, month, evidenceRevision: 0, generationStatus: "outdated",
    generationLease: null, sourceRevision: null, previousMonthRevision: null, promptVersion: null,
    modelId: null, generatedAt: null, counts: null, narrative: null, failureCode: null, updatedAt: t,
  };
}

type Plan =
  | { kind: "done"; status: InsightsStatus; evidenceRevision: number }
  | { kind: "generate"; evidenceRevision: number; previousRevision: number; memories: InsightsInputMemory[]; counts: InsightsCounts };

export const getMonthlyInsights: Handler<"getMonthlyInsights"> = async ({ uid, request, store, now, op }) => {
  const rid = request.requestId;
  const month = request.month as MonthKey;
  const prevMonth = previousMonth(month);
  const mPath = paths.monthlyInsights(uid, month);
  const pPath = paths.monthlyInsights(uid, prevMonth);
  const config = modelConfig("monthlyInsights");
  const promptVersion = PROMPT_VERSIONS.monthlyInsights;

  // ── 1–2. Counts + cache decision (retry if a memory write lands while we read) ──────
  let plan: Plan | null = null;
  for (let attempt = 0; attempt < 3 && !plan; attempt++) {
    const before = await store.runTransaction((tx) => tx.get(mPath));
    const memories = await savedMemoriesOf(store, uid, month);
    plan = await store.runTransaction(async (tx): Promise<Plan | null> => {
      const profile = await tx.get(paths.user(uid));
      const doc = await tx.get(mPath);
      const prev = await tx.get(pPath);
      if (profile?.onboardingState !== "completed") throw new MemoraFailure("onboardingIncomplete");
      if (rev(doc) !== rev(before)) return null; // evidence moved; read again
      const t = now();
      const evidenceRevision = rev(doc);
      const counts = computeCounts(memories, evidenceRevision);

      if (!doc && memories.length === 0) return { kind: "done", status: "ready", evidenceRevision: 0 };

      const base: DocData = doc ? {} : { ...emptyDoc(month, t) };
      // Any difference counts — including counts stored in an older shape (e.g. lifeAreas before tags).
      const countsStale = !doc?.counts || !sameCounts(doc.counts as DocData, counts);
      if (countsStale) base.counts = counts;

      const stampValid = doc?.narrative != null && isInsightsCacheValid(
        {
          sourceRevision: doc.sourceRevision as number,
          previousMonthRevision: doc.previousMonthRevision as number,
          promptVersion: doc.promptVersion as string,
          modelId: doc.modelId as string,
        },
        { evidenceRevision, previousMonthEvidenceRevision: rev(prev), promptVersion, modelId: config.model },
      );

      const write = (patch: DocData) => {
        if (doc) tx.update(mPath, { ...base, ...patch, updatedAt: t });
        else tx.set(mPath, { ...base, ...patch, updatedAt: t });
      };

      if (stampValid) {
        if (countsStale || doc?.generationStatus !== "ready") write({ generationStatus: "ready", failureCode: null });
        return { kind: "done", status: "ready", evidenceRevision };
      }
      if (memories.length === 0) {
        // Nothing to describe: no narrative, counts are all zero.
        write({ generationStatus: "ready", narrative: null, failureCode: null, sourceRevision: null,
          previousMonthRevision: null, promptVersion: null, modelId: null, generatedAt: null });
        return { kind: "done", status: "ready", evidenceRevision };
      }
      if (doc?.generationStatus === "generating" && !isLeaseFree(doc.generationLease, rid, t)) {
        if (countsStale) write({});
        return { kind: "done", status: "generating", evidenceRevision };
      }
      write({
        generationStatus: "generating", failureCode: null,
        generationLease: { operationId: rid, expiresAt: new Date(t.getTime() + LEASE_MS.insights) },
      });
      return { kind: "generate", evidenceRevision, previousRevision: rev(prev), memories, counts };
    });
  }
  if (!plan) throw new MemoraFailure("operationInProgress", { reason: "evidenceChanging" });
  if (plan.kind === "done") return { month, generationStatus: plan.status, evidenceRevision: plan.evidenceRevision };

  // ── 3. Generate outside any transaction ─────────────────────────────────────
  const g = plan;
  let narrative;
  try {
    let previous: { counts: InsightsCounts; memories: InsightsInputMemory[] } | null = null;
    if (g.memories.length >= INSIGHTS_LIMITS.minMemoriesForComparison) {
      const prevMemories = await savedMemoriesOf(store, uid, prevMonth);
      if (prevMemories.length >= INSIGHTS_LIMITS.minMemoriesForComparison)
        previous = { counts: computeCounts(prevMemories, g.previousRevision), memories: prevMemories };
    }
    const input = buildInsightsInput({ period: `Month: ${month}`, counts: g.counts, memories: g.memories, previous });
    const out = await callStructured({
      config, instructions: INSIGHTS_INSTRUCTIONS, inputText: input.text,
      schemaName: INSIGHTS_SCHEMA_NAME, schema: INSIGHTS_JSON_SCHEMA,
    }, InsightsOutput, "INSIGHTS");
    narrative = validateInsights(out, input.ctx);
  } catch (e) {
    const code = failureCodeOf(e);
    return store.runTransaction(async (tx) => {
      const doc = await tx.get(mPath);
      const result = { month, generationStatus: "failed" as const, evidenceRevision: rev(doc) };
      await op!.complete(tx, result);
      if ((doc?.generationLease as { operationId?: string } | null)?.operationId === rid)
        tx.update(mPath, { generationStatus: "failed", failureCode: code, generationLease: null, updatedAt: now() });
      return result;
    });
  }

  // ── Publish only if the evidence is unchanged ───────────────────────────────
  return store.runTransaction(async (tx) => {
    const doc = await tx.get(mPath);
    const prev = await tx.get(pPath);
    const t = now();
    const ours = (doc?.generationLease as { operationId?: string } | null)?.operationId === rid;
    const valid = isInsightsCacheValid(
      { sourceRevision: g.evidenceRevision, previousMonthRevision: g.previousRevision, promptVersion, modelId: config.model },
      { evidenceRevision: rev(doc), previousMonthEvidenceRevision: rev(prev), promptVersion, modelId: config.model },
    );
    const status: InsightsStatus = ours ? (valid ? "ready" : "outdated") : ((doc?.generationStatus as InsightsStatus) ?? "outdated");
    const result = { month, generationStatus: status, evidenceRevision: rev(doc) };
    await op!.complete(tx, result);
    if (ours) {
      tx.update(mPath, valid
        ? {
            generationStatus: "ready", generationLease: null, failureCode: null, narrative,
            sourceRevision: g.evidenceRevision, previousMonthRevision: g.previousRevision,
            promptVersion, modelId: config.model, generatedAt: t, updatedAt: t,
          }
        : { generationStatus: "outdated", generationLease: null, updatedAt: t });
    }
    return result;
  });
};
