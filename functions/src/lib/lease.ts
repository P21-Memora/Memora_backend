/**
 * Short-lived locks stored as a `Lease` field on a document:
 *   conversations/{cid}.replyLease        — one assistant reply at a time
 *   monthlyInsights/{M}.generationLease   — one Insights generation at a time
 *
 * Rules (docs/contracts/04-idempotency.md):
 * - Lease duration MUST exceed the owning function's timeout, so a live function never loses it.
 * - Re-entrant for the same operationId (a retry of the same request may take it back).
 * - An expired lease can be taken by anyone (crash recovery).
 * - Only the holder may release it.
 * - Acquire/release are tiny transactions; never hold a transaction open during an OpenAI call.
 */
import type { ErrorCode } from "../contracts/enums.ts";
import { MemoraFailure } from "./failure.ts";
import { toMillis, type Tx } from "./store.ts";

export const LEASE_MS = {
  /** sendMessage function timeout is 90 s. */
  reply: 120_000,
  /** getMonthlyInsights function timeout is 150 s. */
  insights: 180_000,
} as const;

export interface LeaseValue { operationId: string; expiresAt: Date }

export function isLeaseFree(existing: unknown, operationId: string, now: Date): boolean {
  if (existing == null) return true;
  const l = existing as { operationId?: unknown; expiresAt?: unknown };
  if (l.operationId === operationId) return true;
  const exp = toMillis(l.expiresAt);
  return exp === null || exp <= now.getTime();
}

/**
 * Inside a transaction: read `path`, take its lease field or throw `heldCode`.
 * Returns the doc data that was read (so callers can reuse it) and the new lease.
 */
export async function acquireDocLease(
  tx: Tx,
  path: string,
  field: string,
  operationId: string,
  now: Date,
  durationMs: number,
  heldCode: ErrorCode,
): Promise<{ data: Record<string, unknown>; lease: LeaseValue }> {
  const data = await tx.get(path);
  if (!data) throw new MemoraFailure("notFound");
  if (!isLeaseFree(data[field], operationId, now)) throw new MemoraFailure(heldCode);
  const lease = { operationId, expiresAt: new Date(now.getTime() + durationMs) };
  tx.update(path, { [field]: lease });
  return { data, lease };
}

/** Inside a transaction (after its reads): clear the lease only if we still hold it. Returns whether we did. */
export function releaseDocLeaseIfHeld(tx: Tx, path: string, data: Record<string, unknown> | undefined, field: string, operationId: string): boolean {
  const l = data?.[field] as { operationId?: unknown } | null | undefined;
  if (!l || l.operationId !== operationId) return false;
  tx.update(path, { [field]: null });
  return true;
}
