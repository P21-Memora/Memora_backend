/**
 * Helpers every memory write uses: snapshots for revisionEffects() and applying its
 * month-level effects (evidenceRevision bump, narrative invalidation) in the same transaction.
 * Firestore requires all reads before writes, so it is split into read + write phases.
 */
import type { MonthKey } from "../contracts/dates.ts";
import { DATA_SCHEMA_VERSION, paths, type MonthlyInsightsDoc, type Write } from "../contracts/model.ts";
import { revisionEffects, type MemorySnapshot, type RevisionEffects } from "../contracts/revisions.ts";
import type { DocData, Tx } from "./store.ts";

export function snapshotOf(doc: DocData | undefined | null): MemorySnapshot | null {
  if (!doc) return null;
  return {
    status: doc.status as MemorySnapshot["status"],
    title: doc.title as string,
    body: doc.body as string,
    emotions: doc.emotions as MemorySnapshot["emotions"],
    tags: (doc.tags as string[]) ?? [],
    experienceDate: doc.experienceDate as string,
    photoIds: (doc.photoIds as string[]) ?? [],
    reflection: (doc.reflection as string | null | undefined) ?? null,
    isFavorite: !!doc.isFavorite,
  };
}

export interface PreparedEffects {
  effects: RevisionEffects;
  months: Map<MonthKey, DocData | undefined>;
}

/** READ phase: compute effects and read the affected monthlyInsights docs. */
export async function prepareEffects(
  tx: Tx, uid: string, before: MemorySnapshot | null, after: MemorySnapshot | null,
): Promise<PreparedEffects> {
  const effects = revisionEffects(before, after);
  const months = new Map<MonthKey, DocData | undefined>();
  for (const m of new Set([...effects.bumpEvidenceMonths, ...effects.clearNarrativeMonths])) {
    months.set(m, await tx.get(paths.monthlyInsights(uid, m)));
  }
  return { effects, months };
}

/** WRITE phase. */
export function writeEffects(tx: Tx, uid: string, p: PreparedEffects, now: Date): void {
  const clear = new Set(p.effects.clearNarrativeMonths);
  const bump = new Set(p.effects.bumpEvidenceMonths);
  for (const [month, doc] of p.months) {
    const path = paths.monthlyInsights(uid, month);
    if (!doc) {
      if (!bump.has(month)) continue; // nothing cached for M+1 → nothing to clear
      const fresh: Write<MonthlyInsightsDoc> = {
        schemaVersion: DATA_SCHEMA_VERSION, month, evidenceRevision: 1, generationStatus: "outdated",
        generationLease: null, sourceRevision: null, previousMonthRevision: null, promptVersion: null,
        modelId: null, generatedAt: null, counts: null, narrative: null, failureCode: null, updatedAt: now,
      };
      tx.set(path, fresh);
      continue;
    }
    const patch: DocData = { updatedAt: now };
    if (bump.has(month)) patch.evidenceRevision = ((doc.evidenceRevision as number) ?? 0) + 1;
    if (clear.has(month)) {
      Object.assign(patch, {
        narrative: null, sourceRevision: null, previousMonthRevision: null, promptVersion: null,
        modelId: null, generatedAt: null,
      });
      if (doc.generationStatus !== "generating") patch.generationStatus = "outdated";
    }
    tx.update(path, patch);
  }
}
