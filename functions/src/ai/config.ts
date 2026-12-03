/**
 * AI configuration and versioning. Spec: docs/contracts/08-ai-schemas.md
 *
 * Model IDs are deployment config (env), chosen by evaluation (item 61) — never hard-coded.
 * PROMPT_VERSIONS: bump the number whenever the prompt text OR its output schema changes.
 * The version is stored on every AI result (memories.generation.promptVersion,
 * monthlyInsights.promptVersion); changing the Insights version invalidates all cached months.
 */
export const PROMPT_VERSIONS = {
  chat: "chat@2",
  memoryDraft: "memoryDraft@3",
  monthlyInsights: "monthlyInsights@3",
  periodInsights: "periodInsights@1",
} as const;

/** Output schema versions (stored as memories.generation.schemaVersion). */
export const SCHEMA_VERSIONS = {
  memoryDraft: "memoryDraft.v2",
  monthlyInsights: "monthlyInsights.v3",
  periodInsights: "periodInsights.v1",
} as const;

export type Workflow = keyof typeof PROMPT_VERSIONS;

export interface ModelConfig {
  model: string;
  maxOutputTokens: number;
}

const ENV_KEYS: Record<Workflow, string> = {
  chat: "CHAT_MODEL",
  memoryDraft: "MEMORY_MODEL",
  monthlyInsights: "INSIGHTS_MODEL",
  periodInsights: "INSIGHTS_MODEL",
};

/** Output-token budgets per call (item 56 adds per-user budgets). */
export const MAX_OUTPUT_TOKENS: Record<Workflow, number> = {
  chat: 400,
  memoryDraft: 1500,
  monthlyInsights: 2500,
  periodInsights: 2500,
};

export function modelConfig(workflow: Workflow, env: Record<string, string | undefined> = process.env): ModelConfig {
  const model = env[ENV_KEYS[workflow]];
  if (!model) throw new Error(`${ENV_KEYS[workflow]} is not configured`);
  return { model, maxOutputTokens: MAX_OUTPUT_TOKENS[workflow] };
}
