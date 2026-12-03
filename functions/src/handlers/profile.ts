/**
 * completeOnboarding + updateProfile (item 15).
 * Both are "set" operations (no requestId). The profile doc is created on first write with
 * every field present (nullable fields as null) so the app's UserProfile decoder always works.
 */
import { DEFAULT_RESPONSE_STYLE, GOALS } from "../contracts/enums.ts";
import { DATA_SCHEMA_VERSION, paths, type UserProfileDoc, type Write } from "../contracts/model.ts";
import { FALLBACK_TIMEZONE } from "../contracts/dates.ts";
import { canonicalize } from "../contracts/revisions.ts";
import type { Handler } from "../handle.ts";
import { DELETE_FIELD, type DocData } from "../lib/store.ts";
import { verifyAvatar } from "../lib/photos.ts";
import { storagePaths } from "../contracts/storage.ts";
import { USER_AGREEMENT_VERSION } from "../contracts/agreement.ts";
import { MemoraFailure } from "../lib/failure.ts";

/** Questionnaire version stored on the profile. Bump when the questions change.
 *  2 (Dec 2026): the optional "About you" demographics step was dropped. */
export const PROFILE_VERSION = 2;
/** Number of questionnaire steps in the app (name, goals, style); completion stores this as onboardingStep. */
export const ONBOARDING_STEPS = 3;

/** Profiles from before PROFILE_VERSION 2 may still hold demographic answers; any profile write removes them. */
const dropLegacyDemographics = (existing: DocData | undefined): DocData =>
  existing && "demographics" in existing ? { demographics: DELETE_FIELD } : {};

function newProfile(t: Date): Write<UserProfileDoc> {
  return {
    schemaVersion: DATA_SCHEMA_VERSION,
    displayName: null,
    avatarPhotoId: null,
    timezone: FALLBACK_TIMEZONE,
    goals: [],
    responseStyle: DEFAULT_RESPONSE_STYLE,
    onboardingState: "notStarted",
    onboardingStep: 0,
    profileVersion: PROFILE_VERSION,
    onboardingCompletedAt: null,
    currentStreak: 0,
    longestStreak: 0,
    lastReflectionDate: null,
    acceptedAgreementVersion: null,
    agreementAcceptedAt: null,
    createdAt: t,
    updatedAt: t,
  };
}

export const updateProfile: Handler<"updateProfile"> = async ({ uid, request, store, now, photos }) => {
  // A new profile picture must already be uploaded to users/{uid}/avatar/{id}.jpg.
  if (request.avatarPhotoId) await verifyAvatar(photos, uid, request.avatarPhotoId);

  const previousAvatar = await store.runTransaction(async (tx) => {
    const path = paths.user(uid);
    const existing = await tx.get(path);
    const t = now();
    const patch: DocData = { updatedAt: t };

    if (request.displayName !== undefined) patch.displayName = request.displayName;
    if (request.avatarPhotoId !== undefined) patch.avatarPhotoId = request.avatarPhotoId;
    if (request.timezone !== undefined) patch.timezone = request.timezone;
    if (request.goals !== undefined) patch.goals = canonicalize(request.goals, GOALS);
    if (request.responseStyle !== undefined) patch.responseStyle = request.responseStyle;
    if (request.acceptedAgreementVersion !== undefined && existing?.acceptedAgreementVersion !== request.acceptedAgreementVersion) {
      patch.acceptedAgreementVersion = request.acceptedAgreementVersion;
      patch.agreementAcceptedAt = t;
    }

    const state = existing?.onboardingState ?? "notStarted";
    if (request.onboardingStep !== undefined && state !== "completed") {
      patch.onboardingStep = request.onboardingStep;
      patch.onboardingState = "inProgress";
    }

    if (existing) tx.update(path, { ...patch, ...dropLegacyDemographics(existing) });
    else tx.set(path, { ...newProfile(t), ...patch });
    return typeof existing?.avatarPhotoId === "string" ? existing.avatarPhotoId : null;
  });

  // The old picture is no longer referenced: delete it (best effort, after the write committed).
  if (request.avatarPhotoId !== undefined && previousAvatar && previousAvatar !== request.avatarPhotoId && photos) {
    await photos.delete(storagePaths.avatar(uid, previousAvatar)).catch(() => undefined);
  }
  return { ok: true as const };
};

export const completeOnboarding: Handler<"completeOnboarding"> = async ({ uid, request, store, now }) => {
  return store.runTransaction(async (tx) => {
    const path = paths.user(uid);
    const existing = await tx.get(path);
    // New users accept the User Agreement (first onboarding screen) before finishing onboarding.
    if (existing?.onboardingState !== "completed" && existing?.acceptedAgreementVersion !== USER_AGREEMENT_VERSION)
      throw new MemoraFailure("invalidArgument", { field: "acceptedAgreementVersion", reason: "agreementNotAccepted" });
    const t = now();
    const patch = {
      goals: canonicalize(request.goals, GOALS),
      responseStyle: request.responseStyle,
      timezone: request.timezone,
      onboardingState: "completed",
      onboardingStep: ONBOARDING_STEPS,
      profileVersion: PROFILE_VERSION,
      // Repeat calls keep the first completion time.
      onboardingCompletedAt: existing?.onboardingCompletedAt ?? t,
      updatedAt: t,
    };
    if (existing) tx.update(path, { ...patch, ...dropLegacyDemographics(existing) });
    else tx.set(path, { ...newProfile(t), ...patch });
    return { ok: true as const };
  });
};
