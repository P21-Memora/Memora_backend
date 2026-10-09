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

/** Optional reasoning effort per workflow (CHAT_/MEMORY_/INSIGHTS_REASONING_EFFORT) for reasoning models. */
export function reasoningOption(envKey: "CHAT" | "MEMORY" | "INSIGHTS"): { reasoning?: { effort: "minimal" | "low" | "medium" | "high" } } {
  const effort = process.env[`${envKey}_REASONING_EFFORT`];
  return effort ? { reasoning: { effort: effort as "minimal" | "low" | "medium" | "high" } } : {};
}
