/**
 * Domain error thrown by backend code. The callable wrapper (item 9) turns it into
 * HttpsError via errorParts(). Any other thrown value becomes `internal`.
 */
import type { ErrorCode } from "../contracts/enums.ts";

export class MemoraFailure extends Error {
  readonly code: ErrorCode;
  readonly field?: string;
  readonly reason?: string;
  constructor(code: ErrorCode, extra: { field?: string; reason?: string } = {}) {
    super(code + (extra.reason ? `:${extra.reason}` : ""));
    this.name = "MemoraFailure";
    this.code = code;
    this.field = extra.field;
    this.reason = extra.reason;
  }
}

export const failureCodeOf = (e: unknown): ErrorCode => (e instanceof MemoraFailure ? e.code : "internal");
