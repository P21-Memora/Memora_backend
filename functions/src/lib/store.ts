/**
 * Minimal transactional document store used by backend utilities, so they can be
 * unit-tested with an in-memory fake and run on Firestore in production.
 * Paths are full document paths ("users/u1/operations/r1").
 */
import { FieldValue, type Firestore } from "firebase-admin/firestore";

export type DocData = Record<string, unknown>;

/** Value for `Tx.update` that removes a top-level field (Firestore `FieldValue.delete()`). */
export const DELETE_FIELD: unknown = Object.freeze({ __memoraDeleteField: true });
export const isDeleteField = (v: unknown) =>
  typeof v === "object" && v !== null && (v as { __memoraDeleteField?: unknown }).__memoraDeleteField === true;
const toFirestore = (data: DocData): DocData =>
  Object.fromEntries(Object.entries(data).map(([k, v]) => [k, isDeleteField(v) ? FieldValue.delete() : v]));

export interface Tx {
  /** Read a document (all reads must happen before writes, like Firestore). */
  get(path: string): Promise<DocData | undefined>;
  /** Create or overwrite. */
  set(path: string, data: DocData): void;
  /** Merge top-level fields into an existing doc. */
  update(path: string, data: DocData): void;
  delete(path: string): void;
}

export interface ListOptions {
  /** Equality filters, e.g. [["status", "saved"]]. */
  where?: Array<[string, unknown]>;
  orderBy?: string;
  direction?: "asc" | "desc";
  limit?: number;
  /** Inclusive range on one field, e.g. ["experienceDate", { gte: "2026-01-01", lte: "2026-12-31" }]. */
  range?: [string, { gte?: string; lte?: string }];
  /** Only these fields (projection); omit for whole documents. */
  select?: string[];
}

export interface TxStore {
  runTransaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
  /** Non-transactional query of one collection (used to build AI context). Returns [id, data] pairs. */
  list(collectionPath: string, options?: ListOptions): Promise<Array<{ id: string; data: DocData }>>;
}

/** Milliseconds from a Date, a Firestore Timestamp, or null. */
export function toMillis(v: unknown): number | null {
  if (v == null) return null;
  if (v instanceof Date) return v.getTime();
  if (typeof (v as { toMillis?: unknown }).toMillis === "function") return (v as { toMillis(): number }).toMillis();
  if (typeof (v as { seconds?: unknown }).seconds === "number") {
    const t = v as { seconds: number; nanoseconds?: number };
    return t.seconds * 1000 + Math.floor((t.nanoseconds ?? 0) / 1e6);
  }
  throw new Error("not a timestamp");
}

/** Production adapter over firebase-admin. Dates written here are stored as Timestamps. */
export function firestoreStore(db: Firestore): TxStore {
  return {
    runTransaction: (fn) =>
      db.runTransaction((t) =>
        fn({
          get: async (path) => {
            const snap = await t.get(db.doc(path));
            return snap.exists ? (snap.data() as DocData) : undefined;
          },
          set: (path, data) => void t.set(db.doc(path), data),
          update: (path, data) => void t.update(db.doc(path), toFirestore(data)),
          delete: (path) => void t.delete(db.doc(path)),
        }),
      ),
    list: async (collectionPath, o = {}) => {
      let q: FirebaseFirestore.Query = db.collection(collectionPath);
      for (const [f, v] of o.where ?? []) q = q.where(f, "==", v);
      if (o.range) {
        const [f, { gte, lte }] = o.range;
        if (gte !== undefined) q = q.where(f, ">=", gte);
        if (lte !== undefined) q = q.where(f, "<=", lte);
      }
      if (o.orderBy) q = q.orderBy(o.orderBy, o.direction ?? "asc");
      if (o.limit) q = q.limit(o.limit);
      if (o.select) q = q.select(...o.select);
      const snap = await q.get();
      return snap.docs.map((d) => ({ id: d.id, data: d.data() as DocData }));
    },
  };
}
