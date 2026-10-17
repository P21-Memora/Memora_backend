/**
 * Structured logging. RULE: never log message text, memory text, prompts, AI output,
 * photo URLs or emails — only IDs, codes, counts and timings.
 */
import { logger } from "firebase-functions/v2";

export type SafeFields = Record<string, string | number | boolean | null | undefined>;

export const log = {
  info: (event: string, fields: SafeFields = {}) => logger.info(event, fields),
  warn: (event: string, fields: SafeFields = {}) => logger.warn(event, fields),
  /** Logs only the error's name and, for unexpected errors, its stack (no payloads). */
  error: (event: string, err: unknown, fields: SafeFields = {}) =>
    logger.error(event, { ...fields, errorName: err instanceof Error ? err.name : typeof err, stack: err instanceof Error ? err.stack : undefined }),
};
