/**
 * Memora Firestore data model — SOURCE OF TRUTH. Spec: docs/contracts/01-data-model.md
 * Swift mirror: Memora_iOS/Memora_IOS/Contracts/Model.swift
 *
 * Every business record lives under users/{uid}. Clients READ their own docs; all WRITES go
 * through Cloud Functions (except Storage uploads). Nullable fields are always present and
 * written as null — never omitted — so both sides decode the same shape.
 *
 * Each *_FIELDS list must name exactly the interface's keys (compile-time check below each);
 * the Swift structs must use the same property names.
 */
import type {
  AgeRange, ConversationStatus, DeliveryState, Emotion, Gender, Goal, InsightsPeriodKind, InsightsStatus,
  MemoryStatus, MessageRole, OnboardingState, OperationStatus, OperationType, RelationshipStatus,
  ResponseStyle, Situation,
} from "./enums.ts";
import type { CalendarDateString, MonthKey } from "./dates.ts";

/** Structural stand-in for Firestore Timestamp (firebase-admin's Timestamp satisfies it). */
export interface Timestamp { readonly seconds: number; readonly nanoseconds: number }

/** The shape to WRITE with the Admin SDK: Timestamps are given as Date. */
export type Write<T> = T extends Timestamp ? Date
  : T extends (infer U)[] ? Write<U>[]
  : T extends object ? { [K in keyof T]: Write<T[K]> }
  : T;

/** Bump when a document shape changes incompatibly; stored on every doc as schemaVersion. */
export const DATA_SCHEMA_VERSION = 1;

/** Compile-time: K must list exactly the keys of T. */
type Exact<T, K extends readonly (keyof T)[]> = [Exclude<keyof T, K[number]>] extends [never] ? K : never;

// ── Paths ─────────────────────────────────────────────────────────────────────

export const FIRESTORE_COLLECTIONS = [
  "users", "conversations", "messages", "memories", "monthlyInsights", "periodInsights", "operations",
] as const;

export const paths = {
  user: (uid: string) => `users/${uid}`,
  conversations: (uid: string) => `users/${uid}/conversations`,
  conversation: (uid: string, cid: string) => `users/${uid}/conversations/${cid}`,
  messages: (uid: string, cid: string) => `users/${uid}/conversations/${cid}/messages`,
  message: (uid: string, cid: string, mid: string) => `users/${uid}/conversations/${cid}/messages/${mid}`,
  memories: (uid: string) => `users/${uid}/memories`,
  memory: (uid: string, id: string) => `users/${uid}/memories/${id}`,
  monthlyInsightsCol: (uid: string) => `users/${uid}/monthlyInsights`,
  monthlyInsights: (uid: string, month: MonthKey) => `users/${uid}/monthlyInsights/${month}`,
  /** id from contracts/periods.ts: week-YYYY-MM-DD, year-YYYY, all */
  periodInsights: (uid: string, id: string) => `users/${uid}/periodInsights/${id}`,
  operations: (uid: string) => `users/${uid}/operations`, // server-only
  operation: (uid: string, requestId: string) => `users/${uid}/operations/${requestId}`,
} as const;

// ── Shared sub-objects ────────────────────────────────────────────────────────

/** A short-lived lock held by one operation (details in item 4). */
export interface Lease { operationId: string; expiresAt: Timestamp }
export const LEASE_FIELDS = ["operationId", "expiresAt"] as const;
const _ls: Exact<Lease, typeof LEASE_FIELDS> = LEASE_FIELDS;

/** AI text plus the records that support it. */
export interface EvidencedText { text: string; evidenceMemoryIds: string[] }
export const EVIDENCED_TEXT_FIELDS = ["text", "evidenceMemoryIds"] as const;
const _et: Exact<EvidencedText, typeof EVIDENCED_TEXT_FIELDS> = EVIDENCED_TEXT_FIELDS;

// ── users/{uid} ───────────────────────────────────────────────────────────────

export interface UserDemographics {
  ageRange: AgeRange | null;
  gender: Gender | null;
  genderSelfDescription: string | null; // only when gender == selfDescribe; max 40 chars
  situations: Situation[];
  relationshipStatus: RelationshipStatus | null;
}
export const USER_DEMOGRAPHICS_FIELDS = [
  "ageRange", "gender", "genderSelfDescription", "situations", "relationshipStatus",
] as const;
const _ud: Exact<UserDemographics, typeof USER_DEMOGRAPHICS_FIELDS> = USER_DEMOGRAPHICS_FIELDS;

export interface UserProfileDoc {
  schemaVersion: number;
  displayName: string | null;
  avatarPhotoId: string | null; // photo ID; path from storage.ts (item 7)
  timezone: string; // IANA; see 06-dates.md
  goals: Goal[]; // ≤ MAX_GOALS, canonical order
  responseStyle: ResponseStyle;
  demographics: UserDemographics;
  onboardingState: OnboardingState;
  onboardingStep: number; // last completed questionnaire step, for resume
  profileVersion: number; // questionnaire version answered
  onboardingCompletedAt: Timestamp | null;
  currentStreak: number; // item 49
  longestStreak: number;
  lastReflectionDate: CalendarDateString | null;
  /** USER_AGREEMENT_VERSION the user accepted (contracts/agreement.ts); null = not yet. */
  acceptedAgreementVersion: string | null;
  agreementAcceptedAt: Timestamp | null;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}
export const USER_PROFILE_FIELDS = [
  "schemaVersion", "displayName", "avatarPhotoId", "timezone", "goals", "responseStyle", "demographics",
  "onboardingState", "onboardingStep", "profileVersion", "onboardingCompletedAt",
  "currentStreak", "longestStreak", "lastReflectionDate", "acceptedAgreementVersion", "agreementAcceptedAt",
  "createdAt", "updatedAt",
] as const;
const _up: Exact<UserProfileDoc, typeof USER_PROFILE_FIELDS> = USER_PROFILE_FIELDS;

// ── users/{uid}/conversations/{cid} ───────────────────────────────────────────

export interface ConversationDoc {
  schemaVersion: number;
  status: ConversationStatus;
  title: string | null; // short label for Today; null until set
  startedOn: CalendarDateString; // local date of createdAt (profile tz) → default experienceDate
  messageRevision: number; // = sequence of last message (05-revisions.md)
  lastMessageAt: Timestamp | null;
  linkedMemoryId: string | null; // the ONE saved memory (V1)
  currentDraftId: string | null; // latest open draft, for resuming Preview
  replyLease: Lease | null; // non-null while an assistant reply is being generated
  runningSummary: string | null; // AI context for long chats (item 18; may be cut)
  summaryThroughSequence: number | null;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}
export const CONVERSATION_FIELDS = [
  "schemaVersion", "status", "title", "startedOn", "messageRevision", "lastMessageAt",
  "linkedMemoryId", "currentDraftId", "replyLease", "runningSummary", "summaryThroughSequence",
  "createdAt", "updatedAt",
] as const;
const _cv: Exact<ConversationDoc, typeof CONVERSATION_FIELDS> = CONVERSATION_FIELDS;

// ── users/{uid}/conversations/{cid}/messages/{mid} ────────────────────────────

export interface MessageDoc {
  schemaVersion: number;
  role: MessageRole;
  text: string;
  photoIds: string[]; // user messages only; ≤ MAX_PHOTOS_PER_MESSAGE (07-storage.md)
  sequence: number; // 1, 2, 3 … per conversation; orderBy this
  deliveryState: DeliveryState; // stored values: sent | failed
  failureCode: string | null; // safe error code when failed (item 3)
  requestId: string; // operation that created it (idempotency)
  createdAt: Timestamp;
}
export const MESSAGE_FIELDS = [
  "schemaVersion", "role", "text", "photoIds", "sequence", "deliveryState", "failureCode",
  "requestId", "createdAt",
] as const;
const _ms: Exact<MessageDoc, typeof MESSAGE_FIELDS> = MESSAGE_FIELDS;

// ── users/{uid}/memories/{id} ─────────────────────────────────────────────────

/** What the AI last proposed. Effective fields on the memory reflect user edits. */
export interface MemoryAISuggestion {
  title: string;
  body: string;
  emotions: Emotion[];
  tags: string[]; // contracts/tags.ts form
  /** Memora's 1–2 sentence reflection (its own voice, not the user's); null when nothing grounded to say. */
  reflection: string | null;
  /** One question about the most important missing detail; null when the story feels complete. Not editable. */
  followUpQuestion: string | null;
}
export const MEMORY_AI_SUGGESTION_FIELDS = ["title", "body", "emotions", "tags", "reflection", "followUpQuestion"] as const;
const _as: Exact<MemoryAISuggestion, typeof MEMORY_AI_SUGGESTION_FIELDS> = MEMORY_AI_SUGGESTION_FIELDS;

export interface GenerationInfo {
  modelId: string;
  promptVersion: string;
  schemaVersion: string; // OpenAI output schema version (item 8)
  generatedAt: Timestamp;
  evidenceMessageIds: string[];
}
export const GENERATION_INFO_FIELDS = [
  "modelId", "promptVersion", "schemaVersion", "generatedAt", "evidenceMessageIds",
] as const;
const _gi: Exact<GenerationInfo, typeof GENERATION_INFO_FIELDS> = GENERATION_INFO_FIELDS;

export interface MemoryDoc {
  schemaVersion: number;
  status: MemoryStatus;
  title: string;
  body: string;
  experienceDate: CalendarDateString;
  experienceMonth: MonthKey; // derived: experienceDate.slice(0, 7)
  emotions: Emotion[]; // canonical order
  tags: string[]; // canonicalTags form (contracts/tags.ts), user order, ≤ 5
  /** Memora's reflection as the user kept it (edited or removed = null). Never Insights evidence.
   *  Missing on memories written before Dec 2026: read as null. */
  reflection: string | null;
  photoIds: string[];
  isFavorite: boolean;
  revision: number; // 05-revisions.md
  sourceConversationId: string;
  sourceMessageRevision: number;
  replacesMemoryId: string | null; // draft that would replace the conversation's saved memory
  aiSuggestion: MemoryAISuggestion | null;
  generation: GenerationInfo | null;
  savedAt: Timestamp | null;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}
export const MEMORY_FIELDS = [
  "schemaVersion", "status", "title", "body", "experienceDate", "experienceMonth", "emotions",
  "tags", "reflection", "photoIds", "isFavorite", "revision", "sourceConversationId",
  "sourceMessageRevision", "replacesMemoryId", "aiSuggestion", "generation", "savedAt",
  "createdAt", "updatedAt",
] as const;
const _mm: Exact<MemoryDoc, typeof MEMORY_FIELDS> = MEMORY_FIELDS;

// ── users/{uid}/monthlyInsights/{YYYY-MM} ─────────────────────────────────────

/** Computed in code, never by AI. `emotions` keys are Emotion raw values (zeros included); `tags` lists only used tags. */
export interface InsightsCounts {
  sourceRevision: number; // evidenceRevision these counts were computed from
  savedMemoryCount: number;
  emotions: Record<Emotion, number>;
  tags: Record<string, number>;
}
export const INSIGHTS_COUNTS_FIELDS = ["sourceRevision", "savedMemoryCount", "emotions", "tags"] as const;
const _ic: Exact<InsightsCounts, typeof INSIGHTS_COUNTS_FIELDS> = INSIGHTS_COUNTS_FIELDS;

/** AI narrative (refined in item 8). Cleared as a whole by setting it to null. */
export interface InsightsNarrative {
  summaryTitle: string;
  summaryBody: string;
  emotionalSummary: EvidencedText;
  comparison: EvidencedText | null; // null when either month has < 3 saved memories
}
export const INSIGHTS_NARRATIVE_FIELDS = [
  "summaryTitle", "summaryBody", "emotionalSummary", "comparison",
] as const;
const _in: Exact<InsightsNarrative, typeof INSIGHTS_NARRATIVE_FIELDS> = INSIGHTS_NARRATIVE_FIELDS;

export interface MonthlyInsightsDoc {
  schemaVersion: number;
  month: MonthKey; // = doc ID
  evidenceRevision: number; // bumped by memory writes (05-revisions.md)
  generationStatus: InsightsStatus;
  generationLease: Lease | null;
  // Stamp of the published narrative (null when narrative is null):
  sourceRevision: number | null;
  previousMonthRevision: number | null;
  promptVersion: string | null;
  modelId: string | null;
  generatedAt: Timestamp | null;
  counts: InsightsCounts | null;
  narrative: InsightsNarrative | null;
  failureCode: string | null;
  updatedAt: Timestamp;
}
export const MONTHLY_INSIGHTS_FIELDS = [
  "schemaVersion", "month", "evidenceRevision", "generationStatus", "generationLease",
  "sourceRevision", "previousMonthRevision", "promptVersion", "modelId", "generatedAt",
  "counts", "narrative", "failureCode", "updatedAt",
] as const;
const _mi: Exact<MonthlyInsightsDoc, typeof MONTHLY_INSIGHTS_FIELDS> = MONTHLY_INSIGHTS_FIELDS;

// ── users/{uid}/periodInsights/{week-YYYY-MM-DD | year-YYYY | all} ─────────────

/**
 * Insights for a week, a year or all time (months use monthlyInsights). No revision counters:
 * the narrative is stamped with a fingerprint of the memories it was written from, and
 * getPeriodInsights regenerates when the current fingerprint differs.
 */
export interface PeriodInsightsDoc {
  schemaVersion: number;
  kind: InsightsPeriodKind;
  start: CalendarDateString | null; // null for all time
  end: CalendarDateString | null; // last day; null for all time
  generationStatus: InsightsStatus;
  generationLease: Lease | null;
  // Stamp of the published narrative (null when narrative is null):
  fingerprint: string | null;
  promptVersion: string | null;
  modelId: string | null;
  generatedAt: Timestamp | null;
  counts: InsightsCounts | null; // sourceRevision is always 0 here
  narrative: InsightsNarrative | null;
  failureCode: string | null;
  updatedAt: Timestamp;
}
export const PERIOD_INSIGHTS_FIELDS = [
  "schemaVersion", "kind", "start", "end", "generationStatus", "generationLease", "fingerprint",
  "promptVersion", "modelId", "generatedAt", "counts", "narrative", "failureCode", "updatedAt",
] as const;
const _pi: Exact<PeriodInsightsDoc, typeof PERIOD_INSIGHTS_FIELDS> = PERIOD_INSIGHTS_FIELDS;

// ── users/{uid}/operations/{requestId} — SERVER-ONLY (no client read) ─────────

export interface OperationDoc {
  schemaVersion: number;
  type: OperationType;
  status: OperationStatus;
  targetPath: string | null; // doc the operation acts on, e.g. users/u/conversations/c
  payloadHash: string; // same requestId + different payload → reject (item 4)
  leaseExpiresAt: Timestamp | null;
  attempt: number;
  result: Record<string, unknown> | null; // small callable response replayed on retry
  safeErrorCode: string | null;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}
export const OPERATION_FIELDS = [
  "schemaVersion", "type", "status", "targetPath", "payloadHash", "leaseExpiresAt", "attempt",
  "result", "safeErrorCode", "createdAt", "updatedAt",
] as const;
const _op: Exact<OperationDoc, typeof OPERATION_FIELDS> = OPERATION_FIELDS;

/** Registry of shared models. Key = Swift struct name. Operation is server-only (no Swift). */
export const SHARED_MODELS = {
  Lease: LEASE_FIELDS,
  EvidencedText: EVIDENCED_TEXT_FIELDS,
  UserDemographics: USER_DEMOGRAPHICS_FIELDS,
  UserProfile: USER_PROFILE_FIELDS,
  Conversation: CONVERSATION_FIELDS,
  Message: MESSAGE_FIELDS,
  MemoryAISuggestion: MEMORY_AI_SUGGESTION_FIELDS,
  GenerationInfo: GENERATION_INFO_FIELDS,
  Memory: MEMORY_FIELDS,
  InsightsCounts: INSIGHTS_COUNTS_FIELDS,
  InsightsNarrative: INSIGHTS_NARRATIVE_FIELDS,
  MonthlyInsights: MONTHLY_INSIGHTS_FIELDS,
  PeriodInsights: PERIOD_INSIGHTS_FIELDS,
} as const;
