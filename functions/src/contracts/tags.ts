/**
 * Memory tags — SOURCE OF TRUTH. Spec: docs/contracts/02-enums.md (Tags).
 *
 * A tag is stored WITHOUT the leading "#": lowercase letters/digits (any script) joined by
 * single hyphens, e.g. "travel", "first-job". The app shows it as "#travel".
 * Lists keep the user's order, without duplicates. iOS mirrors normalizeTag in Tag.swift.
 */

export const TAG_LIMITS = {
  /** Tags on one memory. */
  maxTagsPerMemory: 5,
  /** Tags the AI suggests on a new draft. */
  maxAISuggestedTags: 3,
  /** UTF-16 code units (JS string length; iOS counts utf16 too). */
  maxTagChars: 30,
  /** Most-used existing tags shown to the AI so it reuses them. */
  maxExistingTagsForAI: 60,
} as const;

/** A valid stored tag. */
/** Starts with a lowercase/caseless letter or digit; combining marks allowed after (e.g. Hindi vowel signs). */
export const TAG_RE = /^[\p{Ll}\p{Lo}\p{N}][\p{Ll}\p{Lo}\p{M}\p{N}]*(?:-[\p{Ll}\p{Lo}\p{M}\p{N}]+)*$/u;

/** Turns user/AI input ("#First Job!") into a stored tag ("first-job"); null when nothing is left. */
export function normalizeTag(raw: string): string | null {
  const t = raw
    .normalize("NFC")
    .toLowerCase()
    .replace(/^[#\s]+/u, "")
    .replace(/[\s_]+/gu, "-")
    .replace(/[^\p{L}\p{M}\p{N}-]/gu, "")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, TAG_LIMITS.maxTagChars)
    .replace(/-+$/g, "");
  return t && TAG_RE.test(t) ? t : null;
}

/** Normalizes, drops empties and duplicates, keeps first-seen order. */
export function canonicalTags(values: readonly string[]): string[] {
  const out: string[] = [];
  for (const v of values) {
    const t = normalizeTag(v);
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}

/** Tag → number of memories, most used first (ties alphabetical). */
export function tagUsage(tagLists: ReadonlyArray<readonly string[] | undefined>): Array<[string, number]> {
  const counts = new Map<string, number>();
  for (const list of tagLists) for (const t of new Set(list ?? [])) counts.set(t, (counts.get(t) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
}
