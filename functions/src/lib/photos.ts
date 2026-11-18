/**
 * Photo access for the backend (items 37–38, 33): ownership checks, image download for OpenAI,
 * and cleanup of photos no record references any more. Paths always come from storagePaths.
 */
import { paths } from "../contracts/model.ts";
import {
  PHOTO_CONVERSATION_METADATA_KEY, STORAGE_LIMITS, storagePaths, unreferencedPhotoIds,
} from "../contracts/storage.ts";
import { MemoraFailure } from "./failure.ts";
import type { TxStore } from "./store.ts";

export interface PhotoObjectInfo { conversationId: string | null; contentType: string | null }

/** Minimal Storage adapter (firebase-admin in production, a fake in tests). */
export interface PhotoStore {
  info(path: string): Promise<PhotoObjectInfo | null>;
  download(path: string): Promise<Buffer>;
  delete(path: string): Promise<void>;
}

/** Item 37: every ID must exist under the caller's uid and be tagged with this conversation. */
export async function verifyPhotos(photos: PhotoStore | undefined, uid: string, conversationId: string, ids: readonly string[]) {
  if (ids.length === 0) return;
  if (!photos) throw new MemoraFailure("photoInvalid", { reason: "storageUnavailable" });
  await Promise.all(ids.map(async (id) => {
    const info = await photos.info(storagePaths.photo(uid, id));
    if (!info || info.conversationId !== conversationId || info.contentType !== "image/jpeg")
      throw new MemoraFailure("photoInvalid");
  }));
}

/** A new profile picture must exist under the caller's avatar folder as a JPEG. */
export async function verifyAvatar(photos: PhotoStore | undefined, uid: string, photoId: string) {
  if (!photos) throw new MemoraFailure("photoInvalid", { reason: "storageUnavailable" });
  const info = await photos.info(storagePaths.avatar(uid, photoId));
  if (!info || info.contentType !== "image/jpeg") throw new MemoraFailure("photoInvalid", { field: "avatarPhotoId" });
}

/** Item 38: base64 data URLs (never public/signed URLs). Missing images are skipped. */
export async function photoDataUrls(photos: PhotoStore | undefined, uid: string, ids: readonly string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!photos) return out;
  await Promise.all(ids.slice(0, STORAGE_LIMITS.maxPhotosPerAIRequest).map(async (id) => {
    try {
      const buf = await photos.download(storagePaths.photo(uid, id));
      out.set(id, `data:image/jpeg;base64,${buf.toString("base64")}`);
    } catch {
      // A missing image shouldn't block the conversation.
    }
  }));
  return out;
}

/**
 * After a memory is deleted or loses photos: delete objects that no message or memory of the
 * same conversation still references. Best effort, runs after the transaction committed.
 */
export async function cleanupPhotos(
  store: TxStore, photos: PhotoStore | undefined, uid: string, conversationId: string, candidates: readonly string[],
): Promise<void> {
  if (!photos || candidates.length === 0) return;
  try {
    const [messages, memories] = await Promise.all([
      store.list(paths.messages(uid, conversationId)),
      store.list(paths.memories(uid), { where: [["sourceConversationId", conversationId]] }),
    ]);
    const refs = [...messages, ...memories].map((r) => (r.data.photoIds as string[]) ?? []);
    const remove = unreferencedPhotoIds(candidates, refs);
    await Promise.all(remove.flatMap((id) => [
      photos.delete(storagePaths.photo(uid, id)).catch(() => undefined),
      photos.delete(storagePaths.thumb(uid, id)).catch(() => undefined),
    ]));
  } catch {
    // Orphans are tolerated in V1.
  }
}

export const conversationIdKey = PHOTO_CONVERSATION_METADATA_KEY;
