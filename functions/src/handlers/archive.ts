/**
 * setFavorite (item 32) and deleteMemory (item 33).
 * - setFavorite: naturally idempotent "set"; does not bump revision or Insights (05-revisions.md).
 * - deleteMemory: removes a draft or saved memory; revisionEffects invalidates Insights for M and M+1;
 *   unlinks the conversation so it can produce a new memory. Photo cleanup arrives with section E.
 */
import { paths } from "../contracts/model.ts";
import type { Handler } from "../handle.ts";
import { MemoraFailure } from "../lib/failure.ts";
import { prepareEffects, snapshotOf, writeEffects } from "../lib/memoryWrites.ts";
import type { DocData } from "../lib/store.ts";
import { cleanupPhotos } from "../lib/photos.ts";

export const setFavorite: Handler<"setFavorite"> = async ({ uid, request, store, now }) => {
  return store.runTransaction(async (tx) => {
    const path = paths.memory(uid, request.memoryId);
    const mem = await tx.get(path);
    if (!mem || mem.status !== "saved") throw new MemoraFailure("notFound");
    if (mem.isFavorite !== request.isFavorite) tx.update(path, { isFavorite: request.isFavorite, updatedAt: now() });
    return { isFavorite: request.isFavorite };
  });
};

export const deleteMemory: Handler<"deleteMemory"> = async ({ uid, request, store, now, op, photos }) => {
  let removed: { conversationId: string; photoIds: string[] } | null = null;
  const result = await store.runTransaction(async (tx) => {
    const path = paths.memory(uid, request.memoryId);
    const mem = await tx.get(path);
    if (!mem || (mem.status !== "saved" && mem.status !== "draft")) throw new MemoraFailure("notFound");
    const convPath = paths.conversation(uid, mem.sourceConversationId as string);
    const conv = await tx.get(convPath);
    const prepared = await prepareEffects(tx, uid, snapshotOf(mem), null);
    const result = { ok: true as const };
    await op!.complete(tx, result);

    const t = now();
    removed = { conversationId: mem.sourceConversationId as string, photoIds: (mem.photoIds as string[]) ?? [] };
    tx.delete(path);
    if (conv) {
      const patch: DocData = {};
      if (conv.linkedMemoryId === request.memoryId) Object.assign(patch, { linkedMemoryId: null, status: "active" });
      if (conv.currentDraftId === request.memoryId) patch.currentDraftId = null;
      if (Object.keys(patch).length) tx.update(convPath, { ...patch, updatedAt: t });
    }
    writeEffects(tx, uid, prepared, t);
    return result;
  });
  // Item 33: delete photos nothing else in the conversation still uses (after commit, best effort).
  const r = removed as { conversationId: string; photoIds: string[] } | null;
  if (r) await cleanupPhotos(store, photos, uid, r.conversationId, r.photoIds);
  return result;
};
