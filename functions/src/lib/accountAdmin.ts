/** Account deletion adapter (item 53): everything under users/{uid} in Firestore and Storage, then the Auth user. */
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { getStorage } from "firebase-admin/storage";
import { paths } from "../contracts/model.ts";
import { storagePaths } from "../contracts/storage.ts";

export interface AccountAdmin {
  deleteStorage(uid: string): Promise<void>;
  deleteFirestore(uid: string): Promise<void>;
  deleteAuthUser(uid: string): Promise<void>;
}

export function adminAccount(): AccountAdmin {
  return {
    async deleteStorage(uid) {
      await getStorage().bucket().deleteFiles({ prefix: storagePaths.userRoot(uid), force: true });
    },
    async deleteFirestore(uid) {
      const db = getFirestore();
      await db.recursiveDelete(db.doc(paths.user(uid)));
    },
    async deleteAuthUser(uid) {
      try {
        await getAuth().deleteUser(uid);
      } catch (e) {
        if ((e as { code?: string }).code !== "auth/user-not-found") throw e;
      }
    },
  };
}
