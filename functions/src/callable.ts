/**
 * Firebase wiring for callables: region, timeouts, secrets, App Check, error mapping, logging.
 * Usage (src/index.ts):  export const sendMessage = callable("sendMessage", {...}, handler)
 */
import { getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { defineSecret } from "firebase-functions/params";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import { FUNCTIONS_REGION, type CallableName } from "./contracts/enums.ts";
import { errorParts } from "./contracts/errors.ts";
import { handleCall, type CallSpec, type Deps, type Handler } from "./handle.ts";
import { MemoraFailure } from "./lib/failure.ts";
import { firestoreStore } from "./lib/store.ts";
import { adminPhotoStore } from "./lib/photoStoreAdmin.ts";
import { accountCreatedAt, adminAccount } from "./lib/accountAdmin.ts";
import { log } from "./log.ts";

/** Set with `firebase functions:secrets:set OPENAI_API_KEY`. Only AI callables may read it. */
export const OPENAI_API_KEY = defineSecret("OPENAI_API_KEY");

/** Function timeouts; leases in lib/lease.ts are longer than these on purpose (04-idempotency.md). */
export const TIMEOUT_SECONDS = { default: 60, ai: 90, insights: 150 } as const;

let deps: Deps | undefined;
function getDeps(): Deps {
  if (!deps) {
    // Check for the DEFAULT app specifically: firebase-functions may already have created its own
    // named app (to verify App Check tokens), so "any app exists" is not enough.
    if (!getApps().some((a) => a.name === "[DEFAULT]")) initializeApp();
    const db = getFirestore();
    db.settings({ ignoreUndefinedProperties: false });
    deps = { store: firestoreStore(db), now: () => new Date(), photos: adminPhotoStore(), account: adminAccount(), accountCreatedAt };
  }
  return deps;
}

export interface CallableOptions extends CallSpec {
  timeoutSeconds?: number;
  /** true → the function may read OPENAI_API_KEY. */
  usesOpenAI?: boolean;
}

export function callable<N extends CallableName>(name: N, options: CallableOptions, handler: Handler<N>) {
  return onCall(
    {
      region: FUNCTIONS_REGION,
      timeoutSeconds: options.timeoutSeconds ?? TIMEOUT_SECONDS.default,
      memory: "512MiB",
      secrets: options.usesOpenAI ? [OPENAI_API_KEY] : [],
      enforceAppCheck: false, // item 55 turns this on
    },
    async (req) => {
      const started = Date.now();
      const uid = req.auth?.uid;
      try {
        const auth = req.auth
          ? { provider: req.auth.token.firebase?.sign_in_provider, emailVerified: req.auth.token.email_verified === true }
          : undefined;
        const res = await handleCall(name, options, getDeps(), { uid, data: req.data, auth }, handler);
        log.info("callable.ok", { name, uid, ms: Date.now() - started });
        return res;
      } catch (e) {
        const ms = Date.now() - started;
        if (e instanceof MemoraFailure) {
          log.info("callable.failed", { name, uid, ms, code: e.code, reason: e.reason });
          const p = errorParts(e.code, { ...(e.field && { field: e.field }), ...(e.reason && { reason: e.reason }) });
          throw new HttpsError(p.httpsCode, p.message, p.details);
        }
        log.error("callable.crashed", e, { name, uid, ms });
        // Safe label only (error class + code), never the message, which could contain user text.
        const err = e as { name?: unknown; code?: unknown };
        const label = [typeof err.name === "string" ? err.name : "Error",
          typeof err.code === "string" || typeof err.code === "number" ? String(err.code) : null]
          .filter(Boolean).join(":");
        const p = errorParts("internal", { reason: `crash:${label}` });
        throw new HttpsError(p.httpsCode, p.message, p.details);
      }
    },
  );
}
