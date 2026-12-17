/**
 * The one code path every callable goes through (no Firebase imports → unit-testable):
 *   auth (+ email verification) → validate request (zod) → idempotency (if the request has a requestId) → handler
 *   → validate response.
 * Failures are MemoraFailure; src/callable.ts turns them into HttpsError.
 */
import { CALLABLES, type CallableRequest, type CallableResponse } from "./contracts/callables.ts";
import type { CallableName, OperationType } from "./contracts/enums.ts";
import { MemoraFailure } from "./lib/failure.ts";
import { runIdempotent, type OperationContext } from "./lib/idempotency.ts";
import type { DocData, TxStore } from "./lib/store.ts";
import type { PhotoStore } from "./lib/photos.ts";
import type { AccountAdmin } from "./lib/accountAdmin.ts";
import { mustVerifyEmail } from "./contracts/account.ts";

export interface Deps {
  store: TxStore;
  now: () => Date;
  /** Cloud Storage access (absent in unit tests that don't use photos). */
  photos?: PhotoStore;
  /** Admin access for account deletion. */
  account?: AccountAdmin;
  /** When the Auth account was created (only asked for unverified email/password users). */
  accountCreatedAt?: (uid: string) => Promise<Date | null>;
}

/** What the Firebase ID token says about how the caller signed in. */
export interface CallerAuth {
  provider: string | undefined;
  emailVerified: boolean;
}

export interface HandlerContext<N extends CallableName> extends Deps {
  uid: string;
  request: CallableRequest<N>;
  /** Present when the callable is idempotent (spec.operationType set). */
  op: OperationContext<DocData> | null;
}

export type Handler<N extends CallableName> = (ctx: HandlerContext<N>) => Promise<CallableResponse<N>>;

export interface CallSpec {
  /** Set for callables whose request carries a requestId; null for naturally idempotent ones. */
  operationType: OperationType | null;
  /** true → unverified email/password accounts may call it too (deleteAccountData). */
  allowUnverifiedEmail?: boolean;
}

export async function handleCall<N extends CallableName>(
  name: N,
  spec: CallSpec,
  deps: Deps,
  call: { uid: string | undefined; data: unknown; auth?: CallerAuth },
  handler: Handler<N>,
): Promise<CallableResponse<N>> {
  if (!call.uid) throw new MemoraFailure("unauthenticated");
  const uid = call.uid;

  // New email/password accounts must verify their address first (contracts/account.ts).
  // The creation-time lookup only happens for unverified email/password callers.
  if (!spec.allowUnverifiedEmail && call.auth?.provider === "password" && !call.auth.emailVerified) {
    const createdAt = deps.accountCreatedAt ? await deps.accountCreatedAt(uid) : null;
    if (mustVerifyEmail({ ...call.auth, createdAt })) throw new MemoraFailure("emailNotVerified");
  }

  const parsed = CALLABLES[name].request.safeParse(call.data);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new MemoraFailure("invalidArgument", { field: issue?.path.join(".") || undefined, reason: issue?.code });
  }
  const request = parsed.data as CallableRequest<N>;

  let response: CallableResponse<N>;
  if (spec.operationType) {
    const requestId = (request as { requestId: string }).requestId;
    response = (await runIdempotent<DocData>(
      deps.store,
      { uid, requestId, type: spec.operationType, payload: request, now: deps.now },
      (op) => handler({ ...deps, uid, request, op }) as Promise<DocData>,
    )) as CallableResponse<N>;
  } else {
    response = await handler({ ...deps, uid, request, op: null });
  }

  // A response that doesn't match the contract is a server bug, never sent to the app.
  const out = CALLABLES[name].response.safeParse(response);
  if (!out.success) throw new MemoraFailure("internal", { reason: "responseContract" });
  return out.data as CallableResponse<N>;
}
