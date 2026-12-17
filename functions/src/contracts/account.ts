/**
 * Email verification — SOURCE OF TRUTH. Swift mirror: Memora_iOS/Memora_IOS/Contracts/EmailVerification.swift
 *
 * Email/password accounts created at or after EMAIL_VERIFICATION_REQUIRED_FROM must verify their
 * email address (Firebase's verification link) before any callable except deleteAccountData runs.
 * Older email/password accounts and Google accounts (already verified) are never asked.
 */
export const EMAIL_VERIFICATION_REQUIRED_FROM = "2026-12-17T21:00:00Z";

export interface SignInFacts {
  /** Firebase token claim firebase.sign_in_provider ("password", "google.com", …). */
  provider: string | undefined;
  /** Firebase token claim email_verified. */
  emailVerified: boolean;
  /** When the Auth account was created; null when unknown (treated as new). */
  createdAt: Date | null;
}

export function mustVerifyEmail(f: SignInFacts): boolean {
  if (f.provider !== "password" || f.emailVerified) return false;
  return f.createdAt === null || f.createdAt.getTime() >= Date.parse(EMAIL_VERIFICATION_REQUIRED_FROM);
}
