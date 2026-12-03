/**
 * In-memory TxStore for unit tests. Transactions run one at a time (serializable),
 * writes are buffered and applied on commit, so a throwing transaction writes nothing.
 */
import { isDeleteField, type DocData, type ListOptions, type Tx, type TxStore } from "./store.ts";

export class MemoryStore implements TxStore {
  readonly docs = new Map<string, DocData>();
  private queue: Promise<unknown> = Promise.resolve();

  runTransaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    const run = async () => {
      const writes: Array<() => void> = [];
      const tx: Tx = {
        get: async (p) => (this.docs.has(p) ? structuredClone(this.docs.get(p)!) : undefined),
        set: (p, d) => void writes.push(() => this.docs.set(p, structuredClone(d))),
        update: (p, d) =>
          void writes.push(() => {
            if (!this.docs.has(p)) throw new Error(`update of missing doc ${p}`);
            const merged: DocData = { ...this.docs.get(p)! };
            for (const [k, v] of Object.entries(d)) {
              if (isDeleteField(v)) delete merged[k];
              else merged[k] = structuredClone(v);
            }
            this.docs.set(p, merged);
          }),
        delete: (p) => void writes.push(() => this.docs.delete(p)),
      };
      const result = await fn(tx);
      for (const w of writes) w();
      return result;
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => undefined);
    return p;
  }

  async list(collectionPath: string, o: ListOptions = {}): Promise<Array<{ id: string; data: DocData }>> {
    const prefix = collectionPath + "/";
    let rows = [...this.docs.entries()]
      .filter(([p]) => p.startsWith(prefix) && !p.slice(prefix.length).includes("/"))
      .map(([p, d]) => ({ id: p.slice(prefix.length), data: structuredClone(d) }))
      .filter((r) => (o.where ?? []).every(([f, v]) => r.data[f] === v))
      .filter((r) => {
        if (!o.range) return true;
        const [f, { gte, lte }] = o.range;
        const v = r.data[f] as string;
        return (gte === undefined || v >= gte) && (lte === undefined || v <= lte);
      });
    if (o.orderBy) {
      const k = o.orderBy;
      const sign = o.direction === "desc" ? -1 : 1;
      const val = (x: unknown) => (x instanceof Date ? x.getTime() : (x as number | string));
      rows.sort((a, b) => (val(a.data[k]) < val(b.data[k]) ? -sign : val(a.data[k]) > val(b.data[k]) ? sign : 0));
    }
    if (o.limit) rows = rows.slice(0, o.limit);
    if (o.select) rows = rows.map((r) => ({ id: r.id, data: Object.fromEntries(o.select!.filter((f) => f in r.data).map((f) => [f, r.data[f]])) }));
    return rows;
  }

  get(path: string): DocData | undefined {
    return this.docs.get(path);
  }
}
