/**
 * saveMemory = Keep (item 25). A draft becomes saved only here.
 * - No saved memory yet: the draft itself becomes saved (same ID).
 * - Conversation already has one: needs confirmReplace; the draft's content is copied INTO the
 *   saved memory (its ID is kept) and the draft is discarded.
 * revisionEffects bumps month evidence and clears Insights narratives in the same transaction.
 */
import { paths } from "../contracts/model.ts";
import { addDays, FALLBACK_TIMEZONE, localDateOf } from "../contracts/dates.ts";
import type { Handler } from "../handle.ts";
import { MemoraFailure } from "../lib/failure.ts";
import { prepareEffects, snapshotOf, writeEffects } from "../lib/memoryWrites.ts";
import type { DocData } from "../lib/store.ts";

export const saveMemory: Handler<"saveMemory"> = async ({ uid, request, store, now, op }) => {
  return store.runTransaction(async (tx) => {
    const draftPath = paths.memory(uid, request.draftId);
    const draft = await tx.get(draftPath);
    if (!draft || draft.status !== "draft") throw new MemoraFailure("notFound");
    if (draft.revision !== request.expectedRevision) throw new MemoraFailure("revisionConflict");
    const convPath = paths.conversation(uid, draft.sourceConversationId as string);
    const conv = await tx.get(convPath);
    if (!conv) throw new MemoraFailure("notFound");

    const profile = await tx.get(paths.user(uid));
    const linkedId = typeof conv.linkedMemoryId === "string" ? conv.linkedMemoryId : null;
    const linked = linkedId ? await tx.get(paths.memory(uid, linkedId)) : undefined;
    const replacing = !!linked && linked.status === "saved";
    if (replacing && !request.confirmReplace) throw new MemoraFailure("replaceNotConfirmed");

    const t = now();
    const streak = streakUpdate(profile, t);
    const content: DocData = {
      title: draft.title, body: draft.body, experienceDate: draft.experienceDate,
      experienceMonth: draft.experienceMonth, emotions: draft.emotions, tags: (draft.tags as string[]) ?? [],
      reflection: (draft.reflection as string | null | undefined) ?? null,
      photoIds: draft.photoIds, sourceMessageRevision: draft.sourceMessageRevision,
      aiSuggestion: draft.aiSuggestion, generation: draft.generation,
    };

    if (replacing) {
      const memoryId = linkedId!;
      const after = { ...linked!, ...content };
      const prepared = await prepareEffects(tx, uid, snapshotOf(linked), snapshotOf(after));
      const revision = (linked!.revision as number) + 1;
      const result = { memoryId, revision };
      await op!.complete(tx, result);
      tx.update(paths.memory(uid, memoryId), { ...content, revision, replacesMemoryId: null, savedAt: t, updatedAt: t });
      tx.update(draftPath, { status: "discarded", updatedAt: t });
      tx.update(convPath, { status: "memorySaved", currentDraftId: null, updatedAt: t });
      writeEffects(tx, uid, prepared, t);
      if (streak) tx.update(paths.user(uid), streak);
      return result;
    }

    const after = { ...draft, status: "saved" };
    const prepared = await prepareEffects(tx, uid, snapshotOf(draft), snapshotOf(after));
    const revision = (draft.revision as number) + 1;
    const result = { memoryId: request.draftId, revision };
    await op!.complete(tx, result);
    tx.update(draftPath, { status: "saved", revision, replacesMemoryId: null, savedAt: t, updatedAt: t });
    tx.update(convPath, { status: "memorySaved", linkedMemoryId: request.draftId, currentDraftId: null, updatedAt: t });
    writeEffects(tx, uid, prepared, t);
    if (streak) tx.update(paths.user(uid), streak);
    return result;
  });
};

/**
 * Item 49: reflection streak = consecutive local days with at least one Keep.
 * Returns the profile patch, or null when today already counted.
 */
export function streakUpdate(profile: DocData | undefined, t: Date): DocData | null {
  if (!profile) return null;
  const tz = typeof profile.timezone === "string" ? profile.timezone : FALLBACK_TIMEZONE;
  const today = localDateOf(t, tz);
  const last = profile.lastReflectionDate as string | null;
  if (last === today) return null;
  const current = last === addDays(today, -1) ? ((profile.currentStreak as number) ?? 0) + 1 : 1;
  const longest = Math.max((profile.longestStreak as number) ?? 0, current);
  return { currentStreak: current, longestStreak: longest, lastReflectionDate: today, updatedAt: t };
}
