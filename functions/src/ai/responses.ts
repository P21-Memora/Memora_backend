/**
 * OpenAI Responses API helpers for structured workflows (draft, Insights).
 * Typed against a minimal response shape so it can be unit-tested without the SDK.
 */
import type { z } from "zod";
import { MemoraFailure } from "../lib/failure.ts";
import type { ModelConfig } from "./config.ts";
import type { JsonSchema } from "./strictSchema.ts";

export interface StructuredRequestParams {
  config: ModelConfig;
  instructions: string;
  inputText: string;
  /** Images in order, each optionally preceded by a text label ("Photo p1, sent with m3:").
   *  base64 data URLs only — never public or signed URLs (07-storage.md). */
  images?: Array<{ label?: string; dataUrl: string }>;
  schemaName: string;
  schema: JsonSchema;
}

/** Body for `client.responses.create(...)`. */
export function buildStructuredRequest(p: StructuredRequestParams) {
  return {
    model: p.config.model,
    instructions: p.instructions,
    input: [{
      role: "user" as const,
      content: [
        { type: "input_text" as const, text: p.inputText },
        ...(p.images ?? []).flatMap((img) => [
          ...(img.label ? [{ type: "input_text" as const, text: img.label }] : []),
          { type: "input_image" as const, image_url: img.dataUrl, detail: "low" as const },
        ]),
      ],
    }],
    text: { format: { type: "json_schema" as const, name: p.schemaName, schema: p.schema, strict: true } },
    max_output_tokens: p.config.maxOutputTokens,
    store: false,
  };
}

/** Minimal subset of a Responses API response. */
export interface ResponseLike {
  status?: string; // completed | incomplete | failed | …
  incomplete_details?: { reason?: string } | null;
  output?: Array<{ type: string; content?: Array<{ type: string; text?: string; refusal?: string }> }>;
}

/** Extract and structurally parse the JSON output, mapping every failure to a safe code. */
export function parseStructuredResponse<T>(res: ResponseLike, schema: z.ZodType<T>): T {
  if (res.status === "incomplete")
    throw new MemoraFailure("aiInvalidOutput", { reason: `incomplete:${res.incomplete_details?.reason ?? "unknown"}` });
  if (res.status && res.status !== "completed") throw new MemoraFailure("aiUnavailable", { reason: res.status });
  const parts = (res.output ?? []).filter((o) => o.type === "message").flatMap((o) => o.content ?? []);
  if (parts.some((c) => c.type === "refusal")) throw new MemoraFailure("aiRefused");
  const textOut = parts.filter((c) => c.type === "output_text").map((c) => c.text ?? "").join("");
  let json: unknown;
  try {
    json = JSON.parse(textOut);
  } catch {
    throw new MemoraFailure("aiInvalidOutput", { reason: "notJson" });
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) throw new MemoraFailure("aiInvalidOutput", { reason: "schema" });
  return parsed.data;
}
