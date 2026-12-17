import { test } from "node:test";
import assert from "node:assert/strict";
import { EMAIL_VERIFICATION_REQUIRED_FROM, mustVerifyEmail } from "./account.ts";

test("mustVerifyEmail: only unverified email/password accounts from the cutoff on", () => {
  const cutoff = new Date(EMAIL_VERIFICATION_REQUIRED_FROM);
  const before = new Date(cutoff.getTime() - 1);
  assert.equal(mustVerifyEmail({ provider: "password", emailVerified: false, createdAt: cutoff }), true);
  assert.equal(mustVerifyEmail({ provider: "password", emailVerified: false, createdAt: null }), true);
  assert.equal(mustVerifyEmail({ provider: "password", emailVerified: false, createdAt: before }), false);
  assert.equal(mustVerifyEmail({ provider: "password", emailVerified: true, createdAt: cutoff }), false);
  assert.equal(mustVerifyEmail({ provider: "google.com", emailVerified: false, createdAt: cutoff }), false);
  assert.equal(mustVerifyEmail({ provider: undefined, emailVerified: false, createdAt: cutoff }), false);
});
