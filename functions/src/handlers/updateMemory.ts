/**
 * updateMemory (items 24, 32): edits a draft (Preview → Edit) or a saved memory (Detail → Edit).
 * Only effective fields change; aiSuggestion is kept as the AI proposed it.
 */
import { FALLBACK_TIMEZONE, monthOf, validateExperienceDate } from "../contracts/dates.ts";
import { paths } from "../contracts/model.ts";
import { canonicalEmotions } from "../contracts/revisions.ts";
import { canonicalTags } from "../contracts/tags.ts";
import type { Handler } from "../handle.ts";
import { MemoraFailure } from "../lib/failure.ts";
import { prepareEffects, snapshotOf, writeEffects } from "../lib/memoryWrites.ts";
import type { DocData } from "../lib/store.ts";
import { cleanupPhotos, verifyPhotos } from "../lib/photos.ts";

export const updateMemory: Handler<"updateMemory"> = async ({ uid, request, store, now, op, photos }) => {
  // Photos added in Edit must belong to the memory's conversation (item 37). Checked outside the transaction.
  let conversationId: string | null = null;
  let previousPhotos: string[] = [];
  if (request.patch.photoIds !== undefined) {
    const current = await store.runTransaction((tx) => tx.get(paths.memory(uid, request.memoryId)));
    if (!current) throw new MemoraFailure("notFound");
    conversationId = current.sourceConversationId as string;
    previousPhotos = (current.photoIds as string[]) ?? [];
    const added = request.patch.photoIds.filter((id) => !previousPhotos.includes(id));
    await verifyPhotos(photos, uid, conversationId, added);
  }

  const result = await store.runTransaction(async (tx) => {
    const path = paths.memory(uid, request.memoryId);
    const profile = await tx.get(paths.user(uid));
    const mem = await tx.get(path);
    if (!mem || (mem.status !== "draft" && mem.status !== "saved")) throw new MemoraFailure("notFound");
    if (mem.revision !== request.expectedRevision) throw new MemoraFailure("revisionConflict");

    const p = request.patch;
    const patch: DocData = {};
    if (p.title !== undefined) patch.title = p.title;
    if (p.body !== undefined) patch.body = p.body;
    if (p.emotions !== undefined) patch.emotions = canonicalEmotions(p.emotions);
    if (p.tags !== undefined) patch.tags = canonicalTags(p.tags);
    if (p.reflection !== undefined) patch.reflection = p.reflection;
    if (p.experienceDate !== undefined) {
      const tz = typeof profile?.timezone === "string" ? profile.timezone : FALLBACK_TIMEZONE;
      const d = validateExperienceDate(p.experienceDate, now(), tz);
      if (!d.ok) throw new MemoraFailure("invalidArgument", { field: "patch.experienceDate", reason: d.reason });
      patch.experienceDate = d.date;
      patch.experienceMonth = monthOf(d.date);
    }
    // Added photos were verified above; the revision check guarantees the memory hasn't changed since.
    if (p.photoIds !== undefined) patch.photoIds = p.photoIds;

    const after = { ...mem, ...patch };
    const prepared = await prepareEffects(tx, uid, snapshotOf(mem), snapshotOf(after));
    const revision = prepared.effects.bumpMemoryRevision ? (mem.revision as number) + 1 : (mem.revision as number);
    const result = { revision };
    await op!.complete(tx, result);
    if (prepared.effects.bumpMemoryRevision) {
      const t = now();
      tx.update(path, { ...patch, revision, updatedAt: t });
      writeEffects(tx, uid, prepared, t);
    }
    return result;
  });

  if (conversationId && request.patch.photoIds) {
    const removed = previousPhotos.filter((id) => !request.patch.photoIds!.includes(id));
    await cleanupPhotos(store, photos, uid, conversationId, removed);
  }
  return result;
};
