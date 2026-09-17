/**
 * Guard for OpenAI Structured Outputs (strict) JSON Schemas. We only use the keyword subset
 * that strict mode always accepts; length/count limits are enforced by our validators instead.
 */
export type JsonSchema = Record<string, unknown>;

const ALLOWED = new Set(["type", "properties", "required", "additionalProperties", "items", "enum", "description", "anyOf"]);

/** Throws if the schema uses unsupported keywords, leaves a property optional, or allows extra keys. */
export function assertStrictCompatible(schema: JsonSchema, at = "$"): void {
  for (const k of Object.keys(schema)) if (!ALLOWED.has(k)) throw new Error(`${at}: keyword "${k}" not allowed`);
  const types = ([] as unknown[]).concat(schema.type ?? []);
  if (types.includes("object")) {
    const props = (schema.properties ?? {}) as Record<string, JsonSchema>;
    if (schema.additionalProperties !== false) throw new Error(`${at}: additionalProperties must be false`);
    const req = new Set((schema.required ?? []) as string[]);
    for (const p of Object.keys(props)) {
      if (!req.has(p)) throw new Error(`${at}.${p}: must be required (use a null union for optional)`);
      assertStrictCompatible(props[p], `${at}.${p}`);
    }
  }
  if (types.includes("array")) assertStrictCompatible(schema.items as JsonSchema, `${at}[]`);
  for (const [i, s] of ((schema.anyOf ?? []) as JsonSchema[]).entries()) assertStrictCompatible(s, `${at}|${i}`);
}

// Small builders keep schemas readable.
export const str = (description?: string): JsonSchema => ({ type: "string", ...(description && { description }) });
export const bool = (description?: string): JsonSchema => ({ type: "boolean", ...(description && { description }) });
export const strEnum = (values: readonly string[], description?: string): JsonSchema =>
  ({ type: "string", enum: [...values], ...(description && { description }) });
export const arr = (items: JsonSchema, description?: string): JsonSchema =>
  ({ type: "array", items, ...(description && { description }) });
export const obj = (properties: Record<string, JsonSchema>, description?: string): JsonSchema => ({
  type: "object", properties, required: Object.keys(properties), additionalProperties: false,
  ...(description && { description }),
});
export const nullable = (s: JsonSchema): JsonSchema => ({ anyOf: [s, { type: "null" }] });
