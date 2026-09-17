/**
 * The model never sees Firestore IDs. Records get short aliases (m1, m2… / r1… / p1…),
 * which saves tokens, makes invented IDs easy to detect, and keeps real IDs out of prompts.
 */
export class AliasMap {
  private toAlias = new Map<string, string>();
  private toId = new Map<string, string>();
  constructor(prefix: string, ids: readonly string[]) {
    ids.forEach((id, i) => {
      const a = `${prefix}${i + 1}`;
      this.toAlias.set(id, a);
      this.toId.set(a, id);
    });
  }
  alias(id: string): string {
    const a = this.toAlias.get(id);
    if (!a) throw new Error(`no alias for ${id}`);
    return a;
  }
  /** Real ID for an alias, or undefined if the model invented it. */
  resolve(alias: string): string | undefined {
    return this.toId.get(alias);
  }
  /** Same aliases, restricted to some IDs (e.g. only user messages are valid evidence). */
  subset(ids: readonly string[]): AliasMap {
    const m = new AliasMap("", []);
    for (const id of ids) {
      const a = this.alias(id);
      m.toAlias.set(id, a);
      m.toId.set(a, id);
    }
    return m;
  }
  get size() { return this.toId.size; }
}
