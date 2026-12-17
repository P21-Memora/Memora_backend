/**
 * Memora callable errors — SOURCE OF TRUTH. Spec: docs/contracts/03-callables.md
 * Swift mirror: Memora_iOS/Memora_IOS/Contracts/MemoraError.swift
 *
 * Every thrown error is an HttpsError(httpsCode, message, details) where
 * details = { code: ErrorCode, retryable, field?, reason? }.
 * `message` is a developer string (English, no user content); the app shows its own copy.
 */
import type { ErrorCode } from "./enums.ts";

/** Firebase Functions error codes we use (subset of FunctionsErrorCode). */
export type HttpsCode =
  | "unauthenticated" | "invalid-argument" | "not-found" | "permission-denied" | "already-exists"
  | "failed-precondition" | "aborted" | "resource-exhausted" | "unavailable" | "internal";

export const ERROR_SPEC: Record<ErrorCode, { httpsCode: HttpsCode; retryable: boolean; meaning: string }> = {
  unauthenticated:           { httpsCode: "unauthenticated",     retryable: false, meaning: "No/invalid Firebase Auth token" },
  invalidArgument:           { httpsCode: "invalid-argument",    retryable: false, meaning: "Request failed schema/limit validation (see field, reason)" },
  notFound:                  { httpsCode: "not-found",           retryable: false, meaning: "Target doc missing or not the caller's" },
  requestIdReused:           { httpsCode: "invalid-argument",    retryable: false, meaning: "Same requestId sent with a different payload" },
  operationInProgress:       { httpsCode: "aborted",             retryable: true,  meaning: "Same requestId is still running; retry shortly" },
  revisionConflict:          { httpsCode: "failed-precondition", retryable: false, meaning: "expectedRevision is stale; reload and let the user decide" },
  replyInProgress:           { httpsCode: "failed-precondition", retryable: true,  meaning: "Another reply holds the conversation lease" },
  notEnoughContent:          { httpsCode: "failed-precondition", retryable: false, meaning: "Greeting-only chat; Create Memory needs more detail" },
  draftHasEdits:             { httpsCode: "failed-precondition", retryable: false, meaning: "Regenerate would overwrite user edits; resend with overwriteEdits" },
  replaceNotConfirmed:       { httpsCode: "failed-precondition", retryable: false, meaning: "Keeping this draft replaces a saved memory; resend with confirmReplace" },
  onboardingIncomplete:      { httpsCode: "failed-precondition", retryable: false, meaning: "Profile setup not completed" },
  photoInvalid:              { httpsCode: "permission-denied",   retryable: false, meaning: "Photo missing, not owned, or from another conversation" },
  rateLimited:               { httpsCode: "resource-exhausted",  retryable: true,  meaning: "Per-user limit or token budget reached (item 56)" },
  aiUnavailable:             { httpsCode: "unavailable",         retryable: true,  meaning: "OpenAI timeout/network/5xx; nothing lost" },
  aiRefused:                 { httpsCode: "failed-precondition", retryable: false, meaning: "Model refused the request" },
  aiInvalidOutput:           { httpsCode: "internal",            retryable: true,  meaning: "Output failed schema or evidence validation" },
  accountDeletionInProgress: { httpsCode: "failed-precondition", retryable: false, meaning: "Account is being deleted; all writes refused" },
  emailNotVerified:          { httpsCode: "permission-denied",   retryable: false, meaning: "Email/password account (created on or after EMAIL_VERIFICATION_REQUIRED_FROM) hasn't verified its email" },
  internal:                  { httpsCode: "internal",            retryable: true,  meaning: "Unexpected server error" },
};

export interface ErrorDetails {
  code: ErrorCode;
  retryable: boolean;
  /** Request field that failed validation, e.g. "patch.title". */
  field?: string;
  /** Machine reason, e.g. "tooLong", "inFuture", "tooMany". */
  reason?: string;
}

/** Arguments for `new HttpsError(...)` (wired in item 9). */
export function errorParts(code: ErrorCode, extra: { field?: string; reason?: string } = {}) {
  const spec = ERROR_SPEC[code];
  const details: ErrorDetails = { code, retryable: spec.retryable, ...extra };
  return { httpsCode: spec.httpsCode, message: spec.meaning, details };
}
