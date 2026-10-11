/** firebase-admin Storage implementation of PhotoStore. */
import { getStorage } from "firebase-admin/storage";
import { PHOTO_CONVERSATION_METADATA_KEY } from "../contracts/storage.ts";
import type { PhotoStore } from "./photos.ts";

export function adminPhotoStore(): PhotoStore {
  const bucket = () => getStorage().bucket();
  return {
    async info(path) {
      const file = bucket().file(path);
      const [exists] = await file.exists();
      if (!exists) return null;
      const [meta] = await file.getMetadata();
      const custom = (meta.metadata ?? {}) as Record<string, unknown>;
      const cid = custom[PHOTO_CONVERSATION_METADATA_KEY];
      return { conversationId: typeof cid === "string" ? cid : null, contentType: meta.contentType ?? null };
    },
    async download(path) {
      const [buf] = await bucket().file(path).download();
      return buf;
    },
    async delete(path) {
      await bucket().file(path).delete({ ignoreNotFound: true });
    },
  };
}
