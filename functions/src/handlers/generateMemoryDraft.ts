/**
 * generateMemoryDraft (items 21, 22, 26, 27).
 *   T1  read profile/conversation/(replaced draft); validate date, revision, edits
 *   ── load messages, greeting guard, OpenAI (strict schema) → validateDraft ──
 *   T2  re-check; op.complete; write draft <rid>_draft; discard the replaced/previous draft
 * The draft's effective fields start equal to aiSuggestion; user edits later change only the effective ones.
 */
import { FALLBACK_TIMEZONE, monthOf, validateExperienceDate } from "../contracts/dates.ts";
import { DATA_SCHEMA_VERSION, paths, type MemoryDoc, type Write } from "../contracts/model.ts";
import { modelConfig, PROMPT_VERSIONS, SCHEMA_VERSIONS } from "../ai/config.ts";
import {
  buildDraftInput, MEMORY_DRAFT_INSTRUCTIONS, MEMORY_DRAFT_JSON_SCHEMA, MEMORY_DRAFT_SCHEMA_NAME,
  MemoryDraftOutput, validateDraft, type DraftInputMessage,
} from "../ai/memoryDraft.ts";
import { callStructured } from "../ai/structured.ts";
import type { Handler } from "../handle.ts";
import { MemoraFailure } from "../lib/failure.ts";
import { derivedId } from "../lib/idempotency.ts";
import type { DocData } from "../lib/store.ts";
import { photoDataUrls } from "../lib/photos.ts";
import { STORAGE_LIMITS } from "../contracts/storage.ts";
import { tagUsage } from "../contracts/tags.ts";

/** Item 21: below this much user text (letters/digits) there is too little to write a memory from.
 *  Raised from 20 for memoryDraft@3 ("Better Generated Memories", Change 5); tune from testing. */
export const MIN_USER_CHARS = 80;
const GREETING_RE = /^(hi|hey|hello|yo|sup|hiya|good (morning|afternoon|evening)|thanks?|thank you|ok(ay)?|cool|nice|lol|bye)[\s!.?,]*$/i;

/** True when the user's messages contain something more than greetings/small talk. */
export function hasEnoughContent(userTexts: string[]): boolean {
  const substantive = userTexts.map((t) => t.trim()).filter((t) => t && !GREETING_RE.test(t));
  const chars = substantive.join(" ").replace(/[^\p{L}\p{N}]/gu, "").length;
  return chars >= MIN_USER_CHARS;
}

/** Whether the user edited a draft (effective fields differ from what the AI suggested). */
export function draftHasEdits(d: DocData): boolean {
  const s = d.aiSuggestion as DocData | null;
  if (!s) return false;
  const j = JSON.stringify;
  return d.title !== s.title || d.body !== s.body || j(d.emotions) !== j(s.emotions) || j(d.tags ?? []) !== j(s.tags ?? [])
    || (d.reflection ?? null) !== (s.reflection ?? null);
}

export const generateMemoryDraft: Handler<"generateMemoryDraft"> = async ({ uid, request, store, now, op, photos }) => {
  const rid = request.requestId;
  const cid = request.conversationId;
  const convPath = paths.conversation(uid, cid);
  const draftId = derivedId(rid, "draft");

  // ── T1: checks ────────────────────────────────────────────────────────────
  const setup = await store.runTransaction(async (tx) => {
    const profile = await tx.get(paths.user(uid));
    const conv = await tx.get(convPath);
    const replaced = request.replaceDraftId ? await tx.get(paths.memory(uid, request.replaceDraftId)) : undefined;
    if (!conv) throw new MemoraFailure("notFound");
    if (profile?.onboardingState !== "completed") throw new MemoraFailure("onboardingIncomplete");

    if (request.replaceDraftId) {
      if (!replaced || replaced.status !== "draft" || replaced.sourceConversationId !== cid)
        throw new MemoraFailure("notFound", { field: "replaceDraftId" });
      if (replaced.revision !== request.expectedDraftRevision) throw new MemoraFailure("revisionConflict");
      if (!request.overwriteEdits && draftHasEdits(replaced)) throw new MemoraFailure("draftHasEdits");
    }

    const timezone = typeof profile.timezone === "string" ? profile.timezone : FALLBACK_TIMEZONE;
    const wanted = request.experienceDate ?? (replaced?.experienceDate as string | undefined) ?? (conv.startedOn as string);
    const date = validateExperienceDate(wanted, now(), timezone);
    if (!date.ok) throw new MemoraFailure("invalidArgument", { field: "experienceDate", reason: date.reason });

    return {
      experienceDate: date.date,
      sourceMessageRevision: conv.messageRevision as number,
    };
  });

  // ── Messages → greeting guard → AI ──────────────────────────────────────────
  const rows = await store.list(paths.messages(uid, cid), { orderBy: "sequence" });
  const messages: DraftInputMessage[] = rows
    .filter((r) => (r.data.sequence as number) <= setup.sourceMessageRevision)
    .map((r) => ({
      id: r.id,
      role: r.data.role as "user" | "assistant",
      text: (r.data.text as string) ?? "",
      photoIds: (r.data.photoIds as string[]) ?? [],
    }));
  if (!hasEnoughContent(messages.filter((m) => m.role === "user").map((m) => m.text)))
    throw new MemoraFailure("notEnoughContent");

  // Photos: the draft starts with the conversation's most recent photos; the newest few go to the model.
  const chatPhotoIds = [...new Set(rows
    .filter((r) => r.data.role === "user" && (r.data.sequence as number) <= setup.sourceMessageRevision)
    .flatMap((r) => (r.data.photoIds as string[]) ?? []))];
  const draftPhotoIds = chatPhotoIds.slice(-STORAGE_LIMITS.maxPhotosPerMemory);
  // Order follows the requested IDs (downloads finish in any order); a photo that fails to load is skipped.
  const wantedImages = chatPhotoIds.slice(-STORAGE_LIMITS.maxPhotosPerAIRequest);
  const imageMap = await photoDataUrls(photos, uid, wantedImages);
  const sentPhotoIds = wantedImages.filter((id) => imageMap.has(id));

  const config = modelConfig("memoryDraft");
  // The user's existing tags, so the model reuses them (#travel rather than a new #trip).
  const tagRows = await store.list(paths.memories(uid), { where: [["status", "saved"]], select: ["tags"] });
  const existingTags = tagUsage(tagRows.map((r) => r.data.tags as string[] | undefined)).map(([t]) => t);
  const input = buildDraftInput({ experienceDate: setup.experienceDate, messages, sentPhotoIds, existingTags });
  const images = input.photos.map((p) => ({ label: p.label, dataUrl: imageMap.get(p.id)! }));
  const out = await callStructured({
    config, instructions: MEMORY_DRAFT_INSTRUCTIONS, inputText: input.text, images,
    schemaName: MEMORY_DRAFT_SCHEMA_NAME, schema: MEMORY_DRAFT_JSON_SCHEMA,
  }, MemoryDraftOutput, "MEMORY");
  const { suggestion, evidenceMessageIds } = validateDraft(out, input.userAliases);

  // ── T2: write the draft ─────────────────────────────────────────────────────
  return store.runTransaction(async (tx) => {
    const conv = await tx.get(convPath);
    if (!conv) throw new MemoraFailure("notFound");
    const toDiscard = new Set<string>();
    if (request.replaceDraftId) toDiscard.add(request.replaceDraftId);
    if (typeof conv.currentDraftId === "string" && conv.currentDraftId !== draftId) toDiscard.add(conv.currentDraftId);
    const discardDocs = new Map<string, DocData | undefined>();
    for (const id of toDiscard) discardDocs.set(id, await tx.get(paths.memory(uid, id)));
    const replaced = request.replaceDraftId ? discardDocs.get(request.replaceDraftId) : undefined;
    if (request.replaceDraftId && (!replaced || replaced.status !== "draft" || replaced.revision !== request.expectedDraftRevision))
      throw new MemoraFailure("revisionConflict");

    const t = now();
    const replacesMemoryId = typeof conv.linkedMemoryId === "string" ? conv.linkedMemoryId : null;
    const result = { draftId, revision: 1, sourceMessageRevision: setup.sourceMessageRevision, replacesMemoryId };
    await op!.complete(tx, result);

    const doc: Write<MemoryDoc> = {
      schemaVersion: DATA_SCHEMA_VERSION,
      status: "draft",
      title: suggestion.title,
      body: suggestion.body,
      experienceDate: setup.experienceDate,
      experienceMonth: monthOf(setup.experienceDate),
      emotions: suggestion.emotions,
      tags: suggestion.tags,
      reflection: suggestion.reflection,
      photoIds: draftPhotoIds,
      isFavorite: false,
      revision: 1,
      sourceConversationId: cid,
      sourceMessageRevision: setup.sourceMessageRevision,
      replacesMemoryId,
      aiSuggestion: suggestion,
      generation: {
        modelId: config.model,
        promptVersion: PROMPT_VERSIONS.memoryDraft,
        schemaVersion: SCHEMA_VERSIONS.memoryDraft,
        generatedAt: t,
        evidenceMessageIds,
      },
      savedAt: null,
      createdAt: t,
      updatedAt: t,
    };
    tx.set(paths.memory(uid, draftId), doc);
    for (const [id, d] of discardDocs) {
      if (d?.status === "draft") tx.update(paths.memory(uid, id), { status: "discarded", updatedAt: t });
    }
    tx.update(convPath, { currentDraftId: draftId, updatedAt: t });
    return result;
  });
};
