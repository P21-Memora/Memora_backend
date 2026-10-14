/**
 * deleteAccountData (item 53). Every step is naturally idempotent, so a retry simply finishes the job:
 * Storage objects → Firestore users/{uid} (recursive, includes operations) → Auth user.
 * Registered without an operation record, because that record would be deleted along with the account.
 */
import type { Handler } from "../handle.ts";
import { MemoraFailure } from "../lib/failure.ts";

export const deleteAccountData: Handler<"deleteAccountData"> = async ({ uid, account }) => {
  if (!account) throw new MemoraFailure("internal", { reason: "accountAdminUnavailable" });
  await account.deleteStorage(uid);
  await account.deleteFirestore(uid);
  await account.deleteAuthUser(uid);
  return { ok: true as const };
};
