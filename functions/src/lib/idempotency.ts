/**
 * Request-ID idempotency for callables. Spec: docs/contracts/04-idempotency.md
 *
 *   runIdempotent(store, { uid, requestId, type, payload }, async (ctx) => { ...; return result })
 *
 * State machine of users/{uid}/operations/{requestId}:
 *   (none) ──start──► inProgress ──success──► succeeded   (result stored; later calls replay it)
 *                         │  ▲
 *                     fail│  │retry with same requestId (or takeover after lease expiry)
 *                         ▼  │
 *                       failed
 *
 * Guarantees
 * - Same requestId + same payload after success → stored result, work NOT run again.
 * - Same requestId + different payload or type → requestIdReused.
 * - Same requestId while another attempt holds the lease → operationInProgress.
 * - Records created by work should use IDs derived from the requestId (derivedId) and be written
 *   in the SAME transaction as ctx.complete(), so a crash can never leave a half-done duplicate.
 */
import { createHash } from "node:crypto";
import type { ErrorCode, OperationType } from "../contracts/enums.ts";
import { DATA_SCHEMA_VERSION, paths } from "../contracts/model.ts";
import { PHOTO_ID_RE } from "../contracts/storage.ts";
import { MemoraFailure, failureCodeOf } from "./failure.ts";
import { toMillis, type DocData, type Tx, type TxStore } from "./store.ts";

/** Operation lease; must exceed the longest callable timeout (150 s). */
export const OPERATION_LEASE_MS = 180_000;

/** Canonical JSON (sorted keys) → sha256 hex. `requestId` is excluded. */
export function payloadHash(type: OperationType, payload: unknown): string {
  const canon = (v: unknown): unknown =>
    Array.isArray(v) ? v.map(canon)
    : v && typeof v === "object"
      ? Object.fromEntries(Object.keys(v).filter((k) => k !== "requestId").sort().map((k) => [k, canon((v as DocData)[k])]))
      : v;
  return createHash("sha256").update(JSON.stringify([type, canon(payload)])).digest("hex");
}

/** Deterministic child ID for records an operation creates, e.g. derivedId(rid, "user"). */
export const derivedId = (requestId: string, role: string) => `${requestId}_${role}`;

export interface OperationContext<R> {
  readonly uid: string;
  readonly requestId: string;
  readonly attempt: number;
  readonly now: () => Date;
  /**
   * Call inside the work's FINAL transaction, after its reads. Verifies this attempt still
   * owns the operation and marks it succeeded with `result` atomically with the work's writes.
   */
  complete(tx: Tx, result: R): Promise<void>;
}

export interface RunOptions {
  uid: string;
  requestId: string;
  type: OperationType;
  payload: unknown;
  targetPath?: string | null;
  now?: () => Date;
  leaseMs?: number;
}

export async function runIdempotent<R extends DocData>(
  store: TxStore,
  opts: RunOptions,
  work: (ctx: OperationContext<R>) => Promise<R>,
): Promise<R> {
  const now = opts.now ?? (() => new Date());
  const leaseMs = opts.leaseMs ?? OPERATION_LEASE_MS;
  if (!PHOTO_ID_RE.test(opts.requestId)) throw new MemoraFailure("invalidArgument", { field: "requestId", reason: "format" });
  const opPath = paths.operation(opts.uid, opts.requestId);
  const hash = payloadHash(opts.type, opts.payload);

  // 1. Start or resume.
  const start = await store.runTransaction(async (tx) => {
    const op = await tx.get(opPath);
    const t = now();
    const lease = new Date(t.getTime() + leaseMs);
    if (!op) {
      tx.set(opPath, {
        schemaVersion: DATA_SCHEMA_VERSION, type: opts.type, status: "inProgress",
        targetPath: opts.targetPath ?? null, payloadHash: hash, leaseExpiresAt: lease, attempt: 1,
        result: null, safeErrorCode: null, createdAt: t, updatedAt: t,
      });
      return { replay: null, attempt: 1 };
    }
    if (op.type !== opts.type || op.payloadHash !== hash) throw new MemoraFailure("requestIdReused");
    if (op.status === "succeeded") return { replay: op.result as R, attempt: op.attempt as number };
    if (op.status === "inProgress" && (toMillis(op.leaseExpiresAt) ?? 0) > t.getTime())
      throw new MemoraFailure("operationInProgress");
    const attempt = (op.attempt as number) + 1; // failed, or inProgress with an expired lease
    tx.update(opPath, { status: "inProgress", attempt, leaseExpiresAt: lease, safeErrorCode: null, updatedAt: t });
    return { replay: null, attempt };
  });
  if (start.replay) return start.replay;

  // 2. Run the work (its own small transactions; OpenAI calls happen between them).
  let completed = false;
  const ownsOp = (op: DocData | undefined) => op?.status === "inProgress" && op.attempt === start.attempt;
  const ctx: OperationContext<R> = {
    uid: opts.uid, requestId: opts.requestId, attempt: start.attempt, now,
    async complete(tx, result) {
      const op = await tx.get(opPath);
      if (!ownsOp(op)) throw new MemoraFailure("operationInProgress"); // lease lost to a newer attempt
      tx.update(opPath, { status: "succeeded", result, leaseExpiresAt: null, updatedAt: now() });
      completed = true;
    },
  };

  let result: R;
  try {
    result = await work(ctx);
  } catch (e) {
    const code: ErrorCode = failureCodeOf(e);
    await store.runTransaction(async (tx) => {
      const op = await tx.get(opPath);
      if (ownsOp(op)) tx.update(opPath, { status: "failed", safeErrorCode: code, leaseExpiresAt: null, updatedAt: now() });
    }).catch(() => undefined); // best effort; an expired lease also allows retry
    throw e;
  }

  // 3. Work that didn't complete in its own transaction (e.g. read-only or naturally idempotent).
  if (!completed) {
    await store.runTransaction(async (tx) => {
      await ctx.complete(tx, result);
    });
  }
  return result;
}
