/**
 * createConversation — reference handler. Shows the pattern every writing callable follows:
 *   1. IDs derived from the requestId   2. reads, then op.complete(), then writes, in ONE transaction.
 */
import { DATA_SCHEMA_VERSION, paths, type ConversationDoc, type Write } from "../contracts/model.ts";
import { FALLBACK_TIMEZONE, localDateOf } from "../contracts/dates.ts";
import type { Handler } from "../handle.ts";
import { derivedId } from "../lib/idempotency.ts";

export const createConversation: Handler<"createConversation"> = async ({ uid, request, store, now, op }) => {
  const conversationId = derivedId(request.requestId, "conversation");
  return store.runTransaction(async (tx) => {
    const profile = await tx.get(paths.user(uid));
    const t = now();
    const timezone = typeof profile?.timezone === "string" ? profile.timezone : FALLBACK_TIMEZONE;
    const result = { conversationId, startedOn: localDateOf(t, timezone) };
    await op!.complete(tx, result);

    const doc: Write<ConversationDoc> = {
      schemaVersion: DATA_SCHEMA_VERSION,
      status: "active",
      title: null,
      startedOn: result.startedOn,
      messageRevision: 0,
      lastMessageAt: null,
      linkedMemoryId: null,
      currentDraftId: null,
      replyLease: null,
      runningSummary: null,
      summaryThroughSequence: null,
      createdAt: t,
      updatedAt: t,
    };
    tx.set(paths.conversation(uid, conversationId), doc);
    return result;
  });
};
