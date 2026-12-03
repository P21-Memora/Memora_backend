/**
 * The one OpenAI client (key from Secret Manager via OPENAI_API_KEY; never logged).
 * Every SDK error becomes a safe MemoraFailure code.
 */
import OpenAI from "openai";
import { MemoraFailure } from "../lib/failure.ts";

let client: OpenAI | undefined;

export function openai(): OpenAI {
  if (!client) {
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) throw new MemoraFailure("aiUnavailable", { reason: "noKey" });
    client = new OpenAI({ apiKey, timeout: 60_000, maxRetries: 1 });
  }
  return client;
}

export function toAiFailure(e: unknown): MemoraFailure {
  if (e instanceof MemoraFailure) return e;
  if (e instanceof OpenAI.APIError) {
    const status = e.status ?? 0;
    if (status === 429) return new MemoraFailure("aiUnavailable", { reason: "http429" });
    return new MemoraFailure("aiUnavailable", { reason: status ? `http${status}` : "network" });
  }
  return new MemoraFailure("aiUnavailable", { reason: "unknown" });
}

/** Reasoning levels the API accepts. Not every model takes every level: GPT-6 Luna has no `minimal`. */
export const REASONING_EFFORTS = ["none", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
export type ReasoningEffort = (typeof REASONING_EFFORTS)[number];

/** The configured level for a workflow (CHAT_/MEMORY_/INSIGHTS_REASONING_EFFORT); undefined = model default.
 *  An unknown value is ignored (model default) rather than failing every call. */
export function reasoningEffort(envKey: "CHAT" | "MEMORY" | "INSIGHTS", env: Record<string, string | undefined> = process.env): ReasoningEffort | undefined {
  const raw = env[`${envKey}_REASONING_EFFORT`]?.trim().toLowerCase();
  return raw && (REASONING_EFFORTS as readonly string[]).includes(raw) ? (raw as ReasoningEffort) : undefined;
}

/** `{ reasoning: { effort } }` for a request body, or nothing when no level is configured. */
export function reasoningOption(envKey: "CHAT" | "MEMORY" | "INSIGHTS", env: Record<string, string | undefined> = process.env): { reasoning?: { effort: ReasoningEffort } } {
  const effort = reasoningEffort(envKey, env);
  return effort ? { reasoning: { effort } } : {};
}
