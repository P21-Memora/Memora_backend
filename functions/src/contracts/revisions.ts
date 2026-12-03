/**
 * Memora revision rules — SOURCE OF TRUTH. Spec: docs/contracts/05-revisions.md
 *
 * Three counters, each an integer that only goes up:
 *  1. conversations.messageRevision — sequence of the last persisted message.
 *     Drafts record it as sourceMessageRevision → staleness check.
 *  2. memories.revision — bumped by any user-visible edit except favorite.
 *     Clients send expectedRevision → optimistic concurrency (revisionConflict).
 *  3. monthlyInsights/{M}.evidenceRevision — bumped when the SAVED evidence of month M changes.
 *     A cached narrative is valid only while its captured revisions of M and M-1 still match.
 *
 * All bumps happen inside the same Firestore transaction as the write that causes them.
 */
import { EMOTIONS, type Emotion, type MemoryStatus } from "./enums.ts";
import { monthOf, monthsToInvalidate, previousMonth, type CalendarDateString, type MonthKey } from "./dates.ts";

// ── Canonical list order ──────────────────────────────────────────────────────

/** De-duplicate and sort by enum order. Backend stores emotions ONLY in this form (tags: canonicalTags in tags.ts). */
export function canonicalize<T extends string>(values: readonly T[], order: readonly T[]): T[] {
  const set = new Set(values);
  return order.filter((v) => set.has(v));
}
export const canonicalEmotions = (v: readonly Emotion[]) => canonicalize(v, EMOTIONS);

// ── 1. Message revision ───────────────────────────────────────────────────────

/** True when the conversation has moved on since the draft was generated → offer Regenerate. */
export function isDraftStale(draftSourceMessageRevision: number, conversationMessageRevision: number): boolean {
  return conversationMessageRevision > draftSourceMessageRevision;
}

// ── 2 & 3. Memory and month evidence revisions ────────────────────────────────

/** The memory fields revision rules look at. `null` snapshot = memory does not exist. */
export interface MemorySnapshot {
  status: MemoryStatus;
  title: string;
  body: string;
  emotions: Emotion[]; // canonical order
  tags: string[]; // order is user-meaningful
  experienceDate: CalendarDateString;
  photoIds: string[]; // order is user-meaningful
  reflection: string | null; // Memora's line; revisioned but NOT evidence (Insights use the user's words only)
  isFavorite: boolean;
}

/** Fields that feed Insights. Photos and favorite do NOT (V1 Insights is text-only). */
export const EVIDENCE_FIELDS = ["title", "body", "emotions", "tags", "experienceDate"] as const;
/** Fields that bump memories.revision. Everything user-editable except isFavorite. */
export const REVISIONED_FIELDS = [...EVIDENCE_FIELDS, "photoIds", "reflection", "status"] as const;

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const changed = (b: MemorySnapshot, a: MemorySnapshot, fields: readonly (keyof MemorySnapshot)[]) =>
  fields.some((f) => !same(b[f], a[f]));

export interface RevisionEffects {
  /** memories/{id}.revision += 1 */
  bumpMemoryRevision: boolean;
  /** monthlyInsights/{M}.evidenceRevision += 1 for each (create the doc if missing). */
  bumpEvidenceMonths: MonthKey[];
  /** Clear narrative + set status outdated (unless generating) for each. Superset of bump months (adds M+1). */
  clearNarrativeMonths: MonthKey[];
}

/**
 * What a memory write must do to revisions. Pass the memory before and after the write.
 * Create: before = null. Delete: after = null.
 */
export function revisionEffects(before: MemorySnapshot | null, after: MemorySnapshot | null): RevisionEffects {
  const savedBefore = before?.status === "saved" ? before : null;
  const savedAfter = after?.status === "saved" ? after : null;

  const bumpMemoryRevision = !!before && !!after && changed(before, after, REVISIONED_FIELDS);

  // Evidence changes only when a saved memory appears, disappears, or a saved memory's evidence fields change.
  const evidenceChanged =
    (!!savedBefore !== !!savedAfter) ||
    (!!savedBefore && !!savedAfter && changed(savedBefore, savedAfter, EVIDENCE_FIELDS));
  if (!evidenceChanged) return { bumpMemoryRevision, bumpEvidenceMonths: [], clearNarrativeMonths: [] };

  const from = savedBefore ? monthOf(savedBefore.experienceDate) : null;
  const to = savedAfter ? monthOf(savedAfter.experienceDate) : null;
  const bumpEvidenceMonths = [...new Set([from, to].filter((m): m is MonthKey => !!m))].sort();
  return { bumpMemoryRevision, bumpEvidenceMonths, clearNarrativeMonths: monthsToInvalidate(from, to) };
}

// ── Insights cache validity ───────────────────────────────────────────────────

export interface InsightsCacheStamp {
  /** evidenceRevision of month M captured at generation start */
  sourceRevision: number;
  /** evidenceRevision of month M-1 captured at generation start (0 if that doc did not exist) */
  previousMonthRevision: number;
  promptVersion: string;
  modelId: string;
}

export interface CurrentInsightsInputs {
  evidenceRevision: number; // month M (0 if doc missing)
  previousMonthEvidenceRevision: number; // month M-1 (0 if doc missing)
  promptVersion: string; // current backend config
  modelId: string; // current backend config
}

/** Used (a) on read: is the cache reusable? and (b) at generation end: may we publish? */
export function isInsightsCacheValid(stamp: InsightsCacheStamp, now: CurrentInsightsInputs): boolean {
  return (
    stamp.sourceRevision === now.evidenceRevision &&
    stamp.previousMonthRevision === now.previousMonthEvidenceRevision &&
    stamp.promptVersion === now.promptVersion &&
    stamp.modelId === now.modelId
  );
}

/** The two monthlyInsights docs a generation for month M must read (and re-read before publishing). */
export const insightsDependencies = (month: MonthKey): [MonthKey, MonthKey] => [month, previousMonth(month)];
