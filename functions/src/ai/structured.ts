/** Runs a strict-JSON-schema Responses API call and parses the output. */
import type OpenAI from "openai";
import type { z } from "zod";
import { MemoraFailure } from "../lib/failure.ts";
import { openai, reasoningOption, toAiFailure } from "./client.ts";
import { buildStructuredRequest, parseStructuredResponse, type ResponseLike, type StructuredRequestParams } from "./responses.ts";

export async function callStructured<T>(
  params: StructuredRequestParams, schema: z.ZodType<T>, effortKey: "MEMORY" | "INSIGHTS",
): Promise<T> {
  let res: ResponseLike;
  try {
    const body = { ...buildStructuredRequest(params), ...reasoningOption(effortKey) };
    res = (await openai().responses.create(
      body as unknown as OpenAI.Responses.ResponseCreateParamsNonStreaming,
    )) as unknown as ResponseLike;
  } catch (e) {
    throw toAiFailure(e);
  }
  if (!res) throw new MemoraFailure("aiUnavailable", { reason: "empty" });
  return parseStructuredResponse(res, schema);
}
