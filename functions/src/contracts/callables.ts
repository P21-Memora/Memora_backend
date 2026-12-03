/**
 * Memora callable contracts — SOURCE OF TRUTH. Spec: docs/contracts/03-callables.md
 * Swift mirror: Memora_iOS/Memora_IOS/Contracts/Callables.swift
 *
 * Conventions
 * - Requests are strict objects: unknown keys are rejected.
 * - Optional request fields may be OMITTED (Swift encodes nil by omitting the key).
 * - Response fields are always present; "no value" is null.
 * - Every call that creates or changes a record (except profile & favorite, which are
 *   naturally idempotent "set" operations) carries `requestId` (lowercase UUID, item 4).
 * - The uid always comes from the auth token, never from the request.
 */
import { z } from "zod";
import {
  AGE_RANGES, CALLABLE_NAMES, EMOTIONS, GENDERS, GOALS, INSIGHTS_PERIOD_KINDS, INSIGHTS_STATUSES, MAX_GOALS,
  RELATIONSHIP_STATUSES, RESPONSE_STYLES, SITUATIONS, type CallableName,
} from "./enums.ts";
import { isValidCalendarDate, isValidMonthKey, isValidTimeZone } from "./dates.ts";
import { PHOTO_ID_RE, STORAGE_LIMITS } from "./storage.ts";
import { TAG_LIMITS, TAG_RE } from "./tags.ts";
import { isValidPeriodStart } from "./periods.ts";
import { USER_AGREEMENT_VERSION } from "./agreement.ts";

export const TEXT_LIMITS = {
  messageMaxChars: 4000,
  memoryTitleMaxChars: 120,
  memoryBodyMaxChars: 10000,
  /** Memora's reflection under a memory (AI output and user edits). */
  memoryReflectionMaxChars: 300,
  /** The draft's follow-up question (AI output only). */
  followUpQuestionMaxChars: 160,
  displayNameMaxChars: 50,
  genderSelfDescriptionMaxChars: 40,
} as const;

// ── Field building blocks ─────────────────────────────────────────────────────

const uuid = z.string().regex(PHOTO_ID_RE, "lowercase UUID");
const docId = z.string().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/, "document ID");
const requestId = uuid;
const calendarDate = z.string().refine(isValidCalendarDate, "YYYY-MM-DD calendar date");
const monthKey = z.string().refine(isValidMonthKey, "YYYY-MM");
const timezone = z.string().refine(isValidTimeZone, "IANA timezone");
const revision = z.number().int().min(1);
const trimmed = (max: number, min = 1) => z.string().trim().min(min).max(max);
const photoIds = (max: number) =>
  z.array(uuid).max(max).refine((a) => new Set(a).size === a.length, "duplicate photo IDs");
const uniqueList = <T extends string>(values: readonly [T, ...T[]], max?: number) => {
  let s = z.array(z.enum(values));
  if (max !== undefined) s = s.max(max);
  return s.refine((a) => new Set(a).size === a.length, "duplicate values");
};

// ── Shared objects ────────────────────────────────────────────────────────────

export const DemographicsInput = z.strictObject({
  ageRange: z.enum(AGE_RANGES).nullable(),
  gender: z.enum(GENDERS).nullable(),
  genderSelfDescription: trimmed(TEXT_LIMITS.genderSelfDescriptionMaxChars).nullable(),
  situations: uniqueList(SITUATIONS),
  relationshipStatus: z.enum(RELATIONSHIP_STATUSES).nullable(),
});

/** Fields of a memory the user can edit. Omitted = unchanged. */
export const MemoryPatch = z.strictObject({
  title: trimmed(TEXT_LIMITS.memoryTitleMaxChars).optional(),
  body: trimmed(TEXT_LIMITS.memoryBodyMaxChars).optional(),
  experienceDate: calendarDate.optional(),
  emotions: uniqueList(EMOTIONS).optional(),
  /** Edit Memora's reflection; null removes it. */
  reflection: trimmed(TEXT_LIMITS.memoryReflectionMaxChars).nullable().optional(),
  tags: z.array(z.string().max(TAG_LIMITS.maxTagChars).regex(TAG_RE)).max(TAG_LIMITS.maxTagsPerMemory)
    .refine((a) => new Set(a).size === a.length, "duplicate values").optional(),
  photoIds: photoIds(STORAGE_LIMITS.maxPhotosPerMemory).optional(),
}).refine((p) => Object.keys(p).length > 0, "empty patch");

export const OkResponse = z.strictObject({ ok: z.literal(true) });

// ── A. Profile ────────────────────────────────────────────────────────────────

export const CompleteOnboardingRequest = z.strictObject({
  goals: uniqueList(GOALS, MAX_GOALS),
  responseStyle: z.enum(RESPONSE_STYLES),
  demographics: DemographicsInput,
  timezone,
});

/** Used for onboarding progress (resume) and You → settings. */
export const UpdateProfileRequest = z.strictObject({
  displayName: trimmed(TEXT_LIMITS.displayNameMaxChars).nullable().optional(),
  avatarPhotoId: uuid.nullable().optional(),
  timezone: timezone.optional(),
  goals: uniqueList(GOALS, MAX_GOALS).optional(),
  responseStyle: z.enum(RESPONSE_STYLES).optional(),
  demographics: DemographicsInput.optional(),
  onboardingStep: z.number().int().min(0).max(20).optional(),
  /** Accept the User Agreement. Only the current version is accepted (an outdated app is rejected). */
  acceptedAgreementVersion: z.literal(USER_AGREEMENT_VERSION).optional(),
}).refine((p) => Object.keys(p).length > 0, "empty update");

// ── B. Conversation ───────────────────────────────────────────────────────────

export const CreateConversationRequest = z.strictObject({ requestId });
export const CreateConversationResponse = z.strictObject({
  conversationId: docId,
  startedOn: calendarDate,
});

/** Retry after a failed reply = call again with the SAME requestId and payload. */
export const SendMessageRequest = z.strictObject({
  requestId,
  conversationId: docId,
  text: trimmed(TEXT_LIMITS.messageMaxChars, 0),
  photoIds: photoIds(STORAGE_LIMITS.maxPhotosPerMessage),
}).refine((r) => r.text.length > 0 || r.photoIds.length > 0, "empty message");
export const SendMessageResponse = z.strictObject({
  userMessageId: docId,
  assistantMessageId: docId,
  messageRevision: z.number().int().min(2),
});

// ── C. Memory workflow ────────────────────────────────────────────────────────

/**
 * First draft: omit replaceDraftId. Regenerate: pass replaceDraftId + expectedDraftRevision;
 * if the user edited the draft, the server returns draftHasEdits unless overwriteEdits is true.
 * experienceDate omitted → conversation.startedOn (or the existing draft's date on regenerate).
 */
export const GenerateMemoryDraftRequest = z.strictObject({
  requestId,
  conversationId: docId,
  experienceDate: calendarDate.optional(),
  replaceDraftId: docId.optional(),
  expectedDraftRevision: revision.optional(),
  overwriteEdits: z.boolean().optional(),
}).refine((r) => (r.replaceDraftId === undefined) === (r.expectedDraftRevision === undefined),
  "replaceDraftId and expectedDraftRevision go together");
export const GenerateMemoryDraftResponse = z.strictObject({
  draftId: docId,
  revision,
  sourceMessageRevision: z.number().int().min(0),
  /** Non-null when keeping this draft would replace the conversation's saved memory. */
  replacesMemoryId: docId.nullable(),
});

/** Keep. confirmReplace must be true when the draft has replacesMemoryId. */
export const SaveMemoryRequest = z.strictObject({
  requestId,
  draftId: docId,
  expectedRevision: revision,
  confirmReplace: z.boolean(),
});
export const SaveMemoryResponse = z.strictObject({
  memoryId: docId, // the saved memory (existing ID when replacing)
  revision,
});

// ── D. Archive ────────────────────────────────────────────────────────────────

/** Works for drafts (Edit in Preview) and saved memories (Edit in Detail). */
export const UpdateMemoryRequest = z.strictObject({
  requestId,
  memoryId: docId,
  expectedRevision: revision,
  patch: MemoryPatch,
});
export const UpdateMemoryResponse = z.strictObject({ revision });

export const SetFavoriteRequest = z.strictObject({ memoryId: docId, isFavorite: z.boolean() });
export const SetFavoriteResponse = z.strictObject({ isFavorite: z.boolean() });

export const DeleteMemoryRequest = z.strictObject({ requestId, memoryId: docId });

// ── F. Insights ───────────────────────────────────────────────────────────────

/** Returns after counts are current and, if needed, one generation attempt finished. Read the doc via listener. */
export const GetMonthlyInsightsRequest = z.strictObject({ requestId, month: monthKey });
export const GetMonthlyInsightsResponse = z.strictObject({
  month: monthKey,
  generationStatus: z.enum(INSIGHTS_STATUSES),
  evidenceRevision: z.number().int().min(0),
});

/**
 * Week / year / all-time Insights (contracts/periods.ts). week: start = first day of the week;
 * year: start = YYYY-01-01; all: start = null. Same flow as getMonthlyInsights; read periodInsights/{id}.
 */
export const GetPeriodInsightsRequest = z.strictObject({
  requestId,
  kind: z.enum(INSIGHTS_PERIOD_KINDS),
  start: calendarDate.nullable(),
}).refine((r) => isValidPeriodStart(r.kind, r.start), { message: "start doesn't fit kind", path: ["start"] });
export const GetPeriodInsightsResponse = z.strictObject({
  kind: z.enum(INSIGHTS_PERIOD_KINDS),
  start: calendarDate.nullable(),
  generationStatus: z.enum(INSIGHTS_STATUSES),
});

// ── G. Account ────────────────────────────────────────────────────────────────

export const DeleteAccountDataRequest = z.strictObject({ requestId });

// ── Registry ──────────────────────────────────────────────────────────────────

export const CALLABLES = {
  completeOnboarding: { request: CompleteOnboardingRequest, response: OkResponse },
  updateProfile: { request: UpdateProfileRequest, response: OkResponse },
  createConversation: { request: CreateConversationRequest, response: CreateConversationResponse },
  sendMessage: { request: SendMessageRequest, response: SendMessageResponse },
  generateMemoryDraft: { request: GenerateMemoryDraftRequest, response: GenerateMemoryDraftResponse },
  saveMemory: { request: SaveMemoryRequest, response: SaveMemoryResponse },
  updateMemory: { request: UpdateMemoryRequest, response: UpdateMemoryResponse },
  setFavorite: { request: SetFavoriteRequest, response: SetFavoriteResponse },
  deleteMemory: { request: DeleteMemoryRequest, response: OkResponse },
  getMonthlyInsights: { request: GetMonthlyInsightsRequest, response: GetMonthlyInsightsResponse },
  getPeriodInsights: { request: GetPeriodInsightsRequest, response: GetPeriodInsightsResponse },
  deleteAccountData: { request: DeleteAccountDataRequest, response: OkResponse },
} as const satisfies Record<CallableName, { request: z.ZodType; response: z.ZodType }>;

export type CallableRequest<N extends CallableName> = z.infer<(typeof CALLABLES)[N]["request"]>;
export type CallableResponse<N extends CallableName> = z.infer<(typeof CALLABLES)[N]["response"]>;

/** Object field names of a (possibly refined) zod object schema. */
export function fieldNames(schema: z.ZodType): string[] {
  const def = (schema as any)._zod?.def;
  const shape = def?.shape ?? (schema as any).shape;
  if (!shape) throw new Error("not an object schema");
  return Object.keys(shape);
}

/** Named schemas mirrored as Swift structs (Swift name = key). */
export const SHARED_CALLABLE_TYPES: Record<string, z.ZodType> = {
  DemographicsInput,
  MemoryPatch,
  OkResponse,
  CompleteOnboardingRequest,
  UpdateProfileRequest,
  CreateConversationRequest,
  CreateConversationResponse,
  SendMessageRequest,
  SendMessageResponse,
  GenerateMemoryDraftRequest,
  GenerateMemoryDraftResponse,
  SaveMemoryRequest,
  SaveMemoryResponse,
  UpdateMemoryRequest,
  UpdateMemoryResponse,
  SetFavoriteRequest,
  SetFavoriteResponse,
  DeleteMemoryRequest,
  GetMonthlyInsightsRequest,
  GetMonthlyInsightsResponse,
  GetPeriodInsightsRequest,
  GetPeriodInsightsResponse,
  DeleteAccountDataRequest,
};

// Every name in CALLABLE_NAMES has a contract (compile-time via `satisfies` above; runtime guard here).
for (const n of CALLABLE_NAMES) if (!(n in CALLABLES)) throw new Error(`missing contract for ${n}`);
