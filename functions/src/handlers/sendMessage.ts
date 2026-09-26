/**
 * sendMessage (item 17, 20). Timeline (04-idempotency.md):
 *   T2  tx: take conversation.replyLease; write <rid>_user (sent) unless a retry already wrote it
 *   ── OpenAI call, no transaction open ──
 *   T3a tx: write <rid>_assistant; bump messageRevision; release lease; op.complete
 *   T3b tx: mark <rid>_user failed; release lease → error (retry = same request)
 */
import { DATA_SCHEMA_VERSION, paths, type MessageDoc, type Write } from "../contracts/model.ts";
import { FALLBACK_TIMEZONE, localDateOf } from "../contracts/dates.ts";
import type { Goal, ResponseStyle } from "../contracts/enums.ts";
import { generateChatReply, CONTEXT_MESSAGE_LIMIT, MAX_MESSAGES_PER_CONVERSATION, type ChatTurn } from "../ai/chat.ts";
import type { Handler } from "../handle.ts";
import { failureCodeOf, MemoraFailure } from "../lib/failure.ts";
import { derivedId } from "../lib/idempotency.ts";
import { isLeaseFree, LEASE_MS } from "../lib/lease.ts";
import type { DocData } from "../lib/store.ts";
import { photoDataUrls, verifyPhotos } from "../lib/photos.ts";
import { STORAGE_LIMITS } from "../contracts/storage.ts";

const TITLE_MAX = 60;

function titleFrom(text: string): string | null {
  const oneLine = text.replace(/\s+/g, " ").trim();
  if (!oneLine) return null;
  return oneLine.length <= TITLE_MAX ? oneLine : oneLine.slice(0, TITLE_MAX - 1).trimEnd() + "…";
}

export const sendMessage: Handler<"sendMessage"> = async ({ uid, request, store, now, op, photos }) => {
  const rid = request.requestId;
  const cid = request.conversationId;
  const convPath = paths.conversation(uid, cid);
  const userMsgId = derivedId(rid, "user");
  const asstMsgId = derivedId(rid, "assistant");
  const userPath = paths.message(uid, cid, userMsgId);
  const asstPath = paths.message(uid, cid, asstMsgId);

  // Item 37: photos must be the caller's and tagged with this conversation.
  await verifyPhotos(photos, uid, cid, request.photoIds);

  // ── T2: lease + persist the user's message first ───────────────────────────
  const profile = await store.runTransaction(async (tx) => {
    const profile = await tx.get(paths.user(uid));
    const conv = await tx.get(convPath);
    const existing = await tx.get(userPath);
    if (!conv) throw new MemoraFailure("notFound");
    if (profile?.onboardingState !== "completed") throw new MemoraFailure("onboardingIncomplete");
    const t = now();
    if (!isLeaseFree(conv.replyLease, rid, t)) throw new MemoraFailure("replyInProgress");
    const lease = { operationId: rid, expiresAt: new Date(t.getTime() + LEASE_MS.reply) };

    if (existing) {
      // Retry: reuse the saved message; show it as sending again.
      tx.update(userPath, { deliveryState: "sent", failureCode: null });
      tx.update(convPath, { replyLease: lease });
    } else {
      const revision = conv.messageRevision as number;
      if (revision >= MAX_MESSAGES_PER_CONVERSATION) throw new MemoraFailure("rateLimited", { reason: "conversationFull" });
      const seq = revision + 1;
      const msg: Write<MessageDoc> = {
        schemaVersion: DATA_SCHEMA_VERSION, role: "user", text: request.text, photoIds: request.photoIds, sequence: seq,
        deliveryState: "sent", failureCode: null, requestId: rid, createdAt: t,
      };
      tx.set(userPath, msg);
      const convPatch: DocData = { replyLease: lease, messageRevision: seq, lastMessageAt: t, updatedAt: t };
      if (conv.title == null) convPatch.title = titleFrom(request.text) ?? (request.photoIds.length ? "Photo" : null);
      tx.update(convPath, convPatch);
    }
    return profile;
  });

  // ── AI call (no transaction) ───────────────────────────────────────────────
  let reply: string;
  try {
    const recent = await store.list(paths.messages(uid, cid), {
      orderBy: "sequence", direction: "desc", limit: CONTEXT_MESSAGE_LIMIT,
    });
    const rows = recent.reverse().filter((m) =>
      ((m.data.text as string) ?? "").length > 0 || ((m.data.photoIds as string[]) ?? []).length > 0);
    // Item 38: the most recent photos (up to the per-request cap) go to the model as data URLs.
    const recentPhotoIds = rows.filter((m) => m.data.role === "user")
      .flatMap((m) => [...((m.data.photoIds as string[]) ?? [])].reverse()).reverse();
    const wanted = recentPhotoIds.slice(-STORAGE_LIMITS.maxPhotosPerAIRequest);
    const urls = await photoDataUrls(photos, uid, wanted);
    const turns: ChatTurn[] = rows.map((m) => {
      const ids = (m.data.photoIds as string[]) ?? [];
      const images = ids.map((id) => urls.get(id)).filter((u): u is string => !!u);
      return { role: m.data.role as "user" | "assistant", text: (m.data.text as string) ?? "", ...(images.length ? { images } : {}) };
    });
    const timezone = typeof profile.timezone === "string" ? profile.timezone : FALLBACK_TIMEZONE;
    reply = await generateChatReply(
      {
        displayName: (profile.displayName as string | null) ?? null,
        goals: (profile.goals as Goal[]) ?? [],
        responseStyle: profile.responseStyle as ResponseStyle,
      },
      localDateOf(now(), timezone),
      turns,
    );
  } catch (e) {
    // ── T3b: keep the message, mark it failed, free the conversation ────────
    const code = failureCodeOf(e);
    await store.runTransaction(async (tx) => {
      const conv = await tx.get(convPath);
      const msg = await tx.get(userPath);
      if (msg) tx.update(userPath, { deliveryState: "failed", failureCode: code });
      if ((conv?.replyLease as { operationId?: string } | null)?.operationId === rid) tx.update(convPath, { replyLease: null });
    }).catch(() => undefined);
    throw e;
  }

  // ── T3a: save the reply and complete the operation atomically ─────────────
  return store.runTransaction(async (tx) => {
    const conv = await tx.get(convPath);
    if (!conv) throw new MemoraFailure("notFound");
    const t = now();
    const seq = (conv.messageRevision as number) + 1;
    const result = { userMessageId: userMsgId, assistantMessageId: asstMsgId, messageRevision: seq };
    await op!.complete(tx, result);

    const msg: Write<MessageDoc> = {
      schemaVersion: DATA_SCHEMA_VERSION, role: "assistant", text: reply, photoIds: [], sequence: seq,
      deliveryState: "sent", failureCode: null, requestId: rid, createdAt: t,
    };
    tx.set(asstPath, msg);
    tx.update(userPath, { deliveryState: "sent", failureCode: null });
    tx.update(convPath, { messageRevision: seq, lastMessageAt: t, updatedAt: t, replyLease: null });
    return result;
  });
};
