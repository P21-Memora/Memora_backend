import { test } from "node:test";
import assert from "node:assert/strict";
import * as C from "./callables.ts";
import { ERROR_SPEC, errorParts } from "./errors.ts";
import { ERROR_CODES } from "./enums.ts";

const rid = "1a1a1a1a-2b2b-4c3c-8d4d-5e5e5e5e5e5e";
const pid = (n: number) => `0000000${n}-aaaa-4bbb-8ccc-dddddddddddd`;
const ok = (s: any, v: unknown) => assert.ok(s.safeParse(v).success, JSON.stringify(v));
const bad = (s: any, v: unknown) => assert.ok(!s.safeParse(v).success, JSON.stringify(v));

test("sendMessage", () => {
  ok(C.SendMessageRequest, { requestId: rid, conversationId: "c1", text: "Hello there", photoIds: [] });
  ok(C.SendMessageRequest, { requestId: rid, conversationId: "c1", text: "", photoIds: [pid(1)] });
  bad(C.SendMessageRequest, { requestId: rid, conversationId: "c1", text: "   ", photoIds: [] }); // empty
  bad(C.SendMessageRequest, { requestId: rid.toUpperCase(), conversationId: "c1", text: "x", photoIds: [] });
  bad(C.SendMessageRequest, { requestId: rid, conversationId: "c1", text: "x", photoIds: [1, 2, 3, 4, 5].map(pid) });
  bad(C.SendMessageRequest, { requestId: rid, conversationId: "../c1", text: "x", photoIds: [] });
  bad(C.SendMessageRequest, { requestId: rid, conversationId: "c1", text: "x", photoIds: [], uid: "other" }); // strict
  bad(C.SendMessageRequest, { requestId: rid, conversationId: "c1", text: "x".repeat(4001), photoIds: [] });
});

test("profile", () => {
  ok(C.CompleteOnboardingRequest, { goals: ["rememberMoments"], responseStyle: "briefDirect", timezone: "America/Toronto" });
  bad(C.CompleteOnboardingRequest, { goals: ["rememberMoments"], responseStyle: "briefDirect", timezone: "America/Toronto",
    demographics: { ageRange: null, gender: null, genderSelfDescription: null, situations: [], relationshipStatus: null } }); // dropped
  bad(C.CompleteOnboardingRequest, { goals: ["rememberMoments", "understandMyself", "reflectEmotions", "reflectGoals"], responseStyle: "briefDirect", timezone: "America/Toronto" });
  bad(C.CompleteOnboardingRequest, { goals: [], responseStyle: "briefDirect", timezone: "Mars/Base" });
  ok(C.UpdateProfileRequest, { onboardingStep: 2 });
  ok(C.UpdateProfileRequest, { avatarPhotoId: null });
  bad(C.UpdateProfileRequest, {});
});

test("memory workflow", () => {
  ok(C.GenerateMemoryDraftRequest, { requestId: rid, conversationId: "c1" });
  ok(C.GenerateMemoryDraftRequest, { requestId: rid, conversationId: "c1", replaceDraftId: "d1", expectedDraftRevision: 2, overwriteEdits: true });
  bad(C.GenerateMemoryDraftRequest, { requestId: rid, conversationId: "c1", replaceDraftId: "d1" });
  bad(C.GenerateMemoryDraftRequest, { requestId: rid, conversationId: "c1", experienceDate: "2026-02-30" });
  ok(C.SaveMemoryRequest, { requestId: rid, draftId: "d1", expectedRevision: 1, confirmReplace: false });
  ok(C.UpdateMemoryRequest, { requestId: rid, memoryId: "m1", expectedRevision: 3, patch: { emotions: ["proud", "anxious"] } });
  bad(C.UpdateMemoryRequest, { requestId: rid, memoryId: "m1", expectedRevision: 3, patch: {} });
  bad(C.UpdateMemoryRequest, { requestId: rid, memoryId: "m1", expectedRevision: 3, patch: { emotions: ["happy"] } });
  bad(C.UpdateMemoryRequest, { requestId: rid, memoryId: "m1", expectedRevision: 3, patch: { title: "  " } });
  ok(C.UpdateMemoryRequest, { requestId: rid, memoryId: "m1", expectedRevision: 3, patch: { reflection: "My own words." } });
  ok(C.UpdateMemoryRequest, { requestId: rid, memoryId: "m1", expectedRevision: 3, patch: { reflection: null } });
  bad(C.UpdateMemoryRequest, { requestId: rid, memoryId: "m1", expectedRevision: 3, patch: { reflection: "  " } });
  bad(C.UpdateMemoryRequest, { requestId: rid, memoryId: "m1", expectedRevision: 3, patch: { reflection: "x".repeat(301) } });
});

test("insights", () => {
  ok(C.GetMonthlyInsightsRequest, { requestId: rid, month: "2026-09" });
  bad(C.GetMonthlyInsightsRequest, { requestId: rid, month: "2026-9" });
  ok(C.GetPeriodInsightsRequest, { requestId: rid, kind: "week", start: "2026-11-16" });
  ok(C.GetPeriodInsightsRequest, { requestId: rid, kind: "year", start: "2026-01-01" });
  ok(C.GetPeriodInsightsRequest, { requestId: rid, kind: "all", start: null });
  bad(C.GetPeriodInsightsRequest, { requestId: rid, kind: "year", start: "2026-03-01" });
  bad(C.GetPeriodInsightsRequest, { requestId: rid, kind: "all", start: "2026-01-01" });
  bad(C.GetPeriodInsightsRequest, { requestId: rid, kind: "week", start: null });
  bad(C.GetPeriodInsightsRequest, { requestId: rid, kind: "month", start: "2026-11-01" });
});

test("every error code has a spec; parts are well-formed", () => {
  for (const code of ERROR_CODES) assert.ok(ERROR_SPEC[code], code);
  assert.deepEqual(errorParts("invalidArgument", { field: "text", reason: "tooLong" }).details,
    { code: "invalidArgument", retryable: false, field: "text", reason: "tooLong" });
  assert.equal(errorParts("aiUnavailable").httpsCode, "unavailable");
});
