/**
 * Memora Cloud Storage convention — SOURCE OF TRUTH. Spec: docs/contracts/07-storage.md
 * Swift mirror: Memora_iOS/Memora_IOS/Contracts/StoragePaths.swift
 * Rules: storage.rules (repo root) must agree with STORAGE_LIMITS.
 *
 * Firestore stores photo IDs only. Paths are always derived here from (uid, photoId),
 * so a record can never reference another user's object.
 */

export const STORAGE_LIMITS = {
  /** Photos attached to one chat message. */
  maxPhotosPerMessage: 4,
  /** Photos on one memory (draft or saved). */
  maxPhotosPerMemory: 6,
  /** Upload cap for originals and avatars (Storage rules enforce it). */
  maxPhotoBytes: 10 * 1024 * 1024,
  /** Upload cap for thumbnails. */
  maxThumbBytes: 1 * 1024 * 1024,
  /** Client resizes originals so the long edge is at most this many pixels. */
  photoMaxPixels: 2048,
  /** Client thumbnail long edge in pixels. */
  thumbMaxPixels: 400,
  /** JPEG quality the client uses (0–1). */
  jpegQuality: 0.8,
  /** Max images sent to OpenAI in one request (item 38). */
  maxPhotosPerAIRequest: 4,
} as const;

export const PHOTO_CONTENT_TYPE = "image/jpeg";
/** Custom metadata key every chat/memory photo must carry (Storage rules check it). */
export const PHOTO_CONVERSATION_METADATA_KEY = "conversationId";

/** Lowercase UUID (Swift: UUID().uuidString.lowercased()). */
export const PHOTO_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const isValidPhotoId = (s: unknown): s is string => typeof s === "string" && PHOTO_ID_RE.test(s);

export const storagePaths = {
  photo: (uid: string, photoId: string) => `users/${uid}/photos/${photoId}.jpg`,
  thumb: (uid: string, photoId: string) => `users/${uid}/thumbs/${photoId}.jpg`,
  avatar: (uid: string, photoId: string) => `users/${uid}/avatar/${photoId}.jpg`,
  /** Shared default profile picture, used when users/{uid}.avatarPhotoId is null. Read-only for signed-in users. */
  defaultAvatar: () => "defaults/avatar.jpg",
  /** Prefix for account deletion (item 53). */
  userRoot: (uid: string) => `users/${uid}/`,
} as const;

/**
 * Validate a client-supplied list of photo IDs (format, duplicates, count).
 * Ownership/existence/conversation checks happen in item 37 against Storage metadata.
 */
export function validatePhotoIds(
  ids: unknown,
  max: number,
): { ok: true; ids: string[] } | { ok: false; reason: "notAList" | "badId" | "duplicate" | "tooMany" } {
  if (!Array.isArray(ids)) return { ok: false, reason: "notAList" };
  if (!ids.every(isValidPhotoId)) return { ok: false, reason: "badId" };
  if (new Set(ids).size !== ids.length) return { ok: false, reason: "duplicate" };
  if (ids.length > max) return { ok: false, reason: "tooMany" };
  return { ok: true, ids: [...ids] };
}

/**
 * Which of a deleted/edited memory's photos may be removed from Storage.
 * A photo belongs to exactly one conversation, so only that conversation's messages
 * and memories (saved, draft) can still reference it.
 */
export function unreferencedPhotoIds(
  candidateIds: readonly string[],
  stillReferenced: Iterable<readonly string[]>,
): string[] {
  const keep = new Set<string>();
  for (const list of stillReferenced) for (const id of list) keep.add(id);
  return candidateIds.filter((id) => !keep.has(id));
}
