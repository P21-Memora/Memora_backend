/**
 * Memora shared enums — SOURCE OF TRUTH.
 *
 * Swift mirror: Memora_iOS/Memora_IOS/Contracts/Enums.swift
 *
 * Rules
 * - Raw values are lowerCamelCase strings and are stored in Firestore as-is.
 * - Never rename or remove a value that has shipped; add new values instead.
 * - Display labels live in the client (Enums+Display.swift), not here.
 * - Keep this file dependency-free (no zod).
 */

// ── Classification ────────────────────────────────────────────────────────────

export const EMOTIONS = [
  "joyful",
  "proud",
  "hopeful",
  "calm",
  "grateful",
  "relieved",
  "anxious",
  "stressed",
  "sad",
  "frustrated",
  "uncertain",
] as const;
export type Emotion = (typeof EMOTIONS)[number];

// ── Records ───────────────────────────────────────────────────────────────────

/** memories/{id}.status — only `saved` enters the archive and Insights. */
export const MEMORY_STATUSES = [
  "draft", // AI-generated, awaiting review; excluded from archive queries
  "saved", // kept by the user
  "discarded", // superseded by a newer draft or rejected; kept briefly for idempotent replies, then cleaned up
] as const;
export type MemoryStatus = (typeof MEMORY_STATUSES)[number];

/** conversations/{id}.status */
export const CONVERSATION_STATUSES = [
  "active", // no saved memory yet → shown as "Continue" on Today
  "memorySaved", // linkedMemoryId points to a saved memory; can still continue reflecting
] as const;
export type ConversationStatus = (typeof CONVERSATION_STATUSES)[number];

/** messages/{id}.role — clients can never write a system message. */
export const MESSAGE_ROLES = ["user", "assistant"] as const;
export type MessageRole = (typeof MESSAGE_ROLES)[number];

/**
 * messages/{id}.deliveryState (user messages only; assistant messages are always `sent`).
 * `pending` is client-only (optimistic UI) and is never written to Firestore.
 */
export const DELIVERY_STATES = [
  "pending", // client-only: callable in flight
  "sent", // persisted; reply succeeded or is in progress
  "failed", // persisted, but the assistant reply failed → show Retry
] as const;
export type DeliveryState = (typeof DELIVERY_STATES)[number];

// ── Onboarding & profile ──────────────────────────────────────────────────────

/** users/{uid}.onboardingState */
export const ONBOARDING_STATES = ["notStarted", "inProgress", "completed"] as const;
export type OnboardingState = (typeof ONBOARDING_STATES)[number];

export const GOALS = [
  "rememberMoments", // Remember everyday moments
  "understandMyself", // Understand myself
  "reflectEmotions", // Reflect on my emotions
  "reflectGoals", // Reflect on my goals
  "exploreIdeas", // Explore ideas
] as const;
export type Goal = (typeof GOALS)[number];
export const MAX_GOALS = 3;

export const RESPONSE_STYLES = [
  "gentleSupportive",
  "thoughtfulCurious",
  "briefDirect",
] as const;
export type ResponseStyle = (typeof RESPONSE_STYLES)[number];
export const DEFAULT_RESPONSE_STYLE: ResponseStyle = "thoughtfulCurious";

export const AGE_RANGES = [
  "age18to24",
  "age25to34",
  "age35to44",
  "age45to54",
  "age55to64",
  "age65plus",
  "preferNotToSay",
] as const;
export type AgeRange = (typeof AGE_RANGES)[number];

export const GENDERS = ["woman", "man", "nonBinary", "selfDescribe", "preferNotToSay"] as const;
export type Gender = (typeof GENDERS)[number];

/** Multi-select. */
export const SITUATIONS = [
  "studying",
  "working",
  "selfEmployed",
  "lookingForWork",
  "caregiving",
  "retired",
  "other",
] as const;
export type Situation = (typeof SITUATIONS)[number];

export const RELATIONSHIP_STATUSES = [
  "single",
  "inRelationship",
  "marriedOrPartnered",
  "other",
  "preferNotToSay",
] as const;
export type RelationshipStatus = (typeof RELATIONSHIP_STATUSES)[number];

// ── Backend state ─────────────────────────────────────────────────────────────

/** operations/{requestId}.type — one per idempotent callable. */
export const OPERATION_TYPES = [
  "createConversation",
  "sendMessage",
  "generateMemoryDraft",
  "saveMemory",
  "updateMemory",
  "deleteMemory",
  "generateMonthlyInsights",
  "generatePeriodInsights",
  "deleteAccountData",
] as const;
export type OperationType = (typeof OPERATION_TYPES)[number];

/** operations/{requestId}.status */
export const OPERATION_STATUSES = ["inProgress", "succeeded", "failed"] as const;
export type OperationStatus = (typeof OPERATION_STATUSES)[number];

/** Insights periods besides a month (periodInsights docs; contracts/periods.ts). */
export const INSIGHTS_PERIOD_KINDS = ["week", "year", "all"] as const;
export type InsightsPeriodKind = (typeof INSIGHTS_PERIOD_KINDS)[number];

/** monthlyInsights/{YYYY-MM}.generationStatus and periodInsights/{id}.generationStatus */
export const INSIGHTS_STATUSES = [
  "generating", // a generation holds the lease
  "ready", // narrative matches current evidence revisions
  "outdated", // evidence changed; narrative cleared, counts still valid
  "failed", // last generation failed; counts still valid → show Retry
] as const;
export type InsightsStatus = (typeof INSIGHTS_STATUSES)[number];

// ── Callables & errors (contracts in callables.ts / errors.ts) ───────────────

/** Cloud Function names the app calls (httpsCallable). */
export const CALLABLE_NAMES = [
  "completeOnboarding",
  "updateProfile",
  "createConversation",
  "sendMessage",
  "generateMemoryDraft",
  "saveMemory",
  "updateMemory",
  "setFavorite",
  "deleteMemory",
  "getMonthlyInsights",
  "getPeriodInsights",
  "deleteAccountData",
] as const;
export type CallableName = (typeof CALLABLE_NAMES)[number];

/** Safe error codes sent in HttpsError.details.code. Never contain private text. */
export const ERROR_CODES = [
  "unauthenticated",
  "invalidArgument",
  "notFound",
  "requestIdReused",
  "operationInProgress",
  "revisionConflict",
  "replyInProgress",
  "notEnoughContent",
  "draftHasEdits",
  "replaceNotConfirmed",
  "onboardingIncomplete",
  "photoInvalid",
  "rateLimited",
  "aiUnavailable",
  "aiRefused",
  "aiInvalidOutput",
  "accountDeletionInProgress",
  "internal",
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

/** Registry of shared enums. Key = Swift enum name. */
export const SHARED_ENUMS = {
  Emotion: EMOTIONS,
  MemoryStatus: MEMORY_STATUSES,
  ConversationStatus: CONVERSATION_STATUSES,
  MessageRole: MESSAGE_ROLES,
  DeliveryState: DELIVERY_STATES,
  OnboardingState: ONBOARDING_STATES,
  Goal: GOALS,
  ResponseStyle: RESPONSE_STYLES,
  AgeRange: AGE_RANGES,
  Gender: GENDERS,
  Situation: SITUATIONS,
  RelationshipStatus: RELATIONSHIP_STATUSES,
  OperationType: OPERATION_TYPES,
  OperationStatus: OPERATION_STATUSES,
  InsightsStatus: INSIGHTS_STATUSES,
  InsightsPeriodKind: INSIGHTS_PERIOD_KINDS,
  CallableName: CALLABLE_NAMES,
  MemoraErrorCode: ERROR_CODES,
} as const;

/** Region of all callable functions; the app must call the same region. */
export const FUNCTIONS_REGION = "us-central1";

export const SHARED_CONSTANTS = {
  functionsRegion: FUNCTIONS_REGION,
  maxGoals: MAX_GOALS,
  defaultResponseStyle: DEFAULT_RESPONSE_STYLE,
} as const;
