/**
 * Draft evaluation ("Memora — Better Generated Memories", How to test + rollout step 2).
 * Runs FICTIONAL test conversations (scripts/eval/conversations.json) through the memory-draft
 * prompt for every combination of prompt version × model × reasoning effort, and writes:
 *   eval-results/<time>/results.json   every output, status, tokens and latency (with the variant)
 *   eval-results/<time>/blind.md       outputs per conversation as A, B, C… for scoring by the rubric
 *   eval-results/<time>/key.json       which letter is which variant (open only after scoring)
 * Never sends real user data. Images are sent only for photos you put in scripts/eval/photos/<id>.jpg.
 *
 *   npm run eval:drafts                                      # memoryDraft@3 vs @4 on MEMORY_MODEL
 *   npm run eval:drafts -- --models gpt-6.1-terra,gpt-6-luna --efforts none,low,medium
 *   (--efforts default leaves the level out, so the model uses its own default)
 *   npm run eval:drafts -- --prompts 4 --only birthday-dinner,thin
 *
 * Needs OPENAI_API_KEY (environment, or .secret.local in this folder). Costs a few cents per run.
 */
import { readFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import OpenAI from "openai";
import {
  buildDraftInput, MEMORY_DRAFT_INSTRUCTIONS, MEMORY_DRAFT_JSON_SCHEMA, MEMORY_DRAFT_SCHEMA_NAME,
  MemoryDraftOutput, validateDraft,
} from "../src/ai/memoryDraft.ts";
import { buildStructuredRequest, parseStructuredResponse } from "../src/ai/responses.ts";
import { MAX_OUTPUT_TOKENS } from "../src/ai/config.ts";
import { hasEnoughContent } from "../src/handlers/generateMemoryDraft.ts";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");

// ── Options ──────────────────────────────────────────────────────────────────
const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : fallback;
};
const loadEnv = (file) => {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
};
loadEnv(join(root, ".secret.local"));
loadEnv(join(root, ".env"));
if (!process.env.OPENAI_API_KEY) { console.error("OPENAI_API_KEY is not set (environment or .secret.local)."); process.exit(1); }

const PROMPTS = {
  // Older versions are frozen copies; the current one comes from the code.
  2: readFileSync(join(here, "eval", "memoryDraft@2.txt"), "utf8"),
  3: readFileSync(join(here, "eval", "memoryDraft@3.txt"), "utf8"),
  4: MEMORY_DRAFT_INSTRUCTIONS,
};
const prompts = arg("prompts", "3,4").split(",").map((p) => p.trim());
const models = arg("models", process.env.MEMORY_MODEL ?? "gpt-6.1-terra").split(",").map((m) => m.trim());
const efforts = arg("efforts", process.env.MEMORY_REASONING_EFFORT ?? "low").split(",").map((e) => e.trim());
const only = arg("only", "")?.split(",").filter(Boolean) ?? [];
for (const p of prompts) if (!PROMPTS[p]) { console.error(`Unknown prompt version ${p} (have: ${Object.keys(PROMPTS)})`); process.exit(1); }

const conversations = JSON.parse(readFileSync(join(here, "eval", "conversations.json"), "utf8"))
  .filter((c) => !only.length || only.includes(c.id));
const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY, timeout: 90_000, maxRetries: 1 });

// ── Run ──────────────────────────────────────────────────────────────────────
const variants = prompts.flatMap((p) => models.flatMap((m) => efforts.map((e) => ({ prompt: `memoryDraft@${p}`, p, model: m, effort: e }))));
console.log(`${conversations.length} conversations × ${variants.length} variants = ${conversations.length * variants.length} calls`);

const results = [];
for (const c of conversations) {
  const messages = c.messages.map(([role, text, photoIds = []], i) => ({ id: `${c.id}-${i}`, role, text, photoIds }));
  const userTexts = messages.filter((m) => m.role === "user").map((m) => m.text);
  const enough = hasEnoughContent(userTexts);
  const photoFiles = messages.flatMap((m) => m.photoIds).filter((id) => existsSync(join(here, "eval", "photos", `${id}.jpg`)));
  const input = buildDraftInput({ experienceDate: c.experienceDate, messages, sentPhotoIds: photoFiles, existingTags: ["family", "friends", "work", "travel"] });
  const images = input.photos.map((p) => ({
    label: p.label,
    dataUrl: `data:image/jpeg;base64,${readFileSync(join(here, "eval", "photos", `${p.id}.jpg`)).toString("base64")}`,
  }));

  for (const v of variants) {
    const row = { conversation: c.id, aims: c.aims, ...v, passesThreshold: enough };
    if (!enough) {
      // The app would show "Tell Memora a bit more…" instead of drafting.
      results.push({ ...row, outcome: "notEnoughContent (threshold)" });
      continue;
    }
    const body = {
      ...buildStructuredRequest({
        config: { model: v.model, maxOutputTokens: MAX_OUTPUT_TOKENS.memoryDraft },
        instructions: PROMPTS[v.p], inputText: input.text, images,
        schemaName: MEMORY_DRAFT_SCHEMA_NAME, schema: MEMORY_DRAFT_JSON_SCHEMA,
      }),
      // "none" is a real level on GPT-6 models and is sent as is; only "default" leaves it out.
      ...(v.effort && v.effort !== "default" ? { reasoning: { effort: v.effort } } : {}),
    };
    const started = Date.now();
    try {
      const res = await client.responses.create(body);
      const ms = Date.now() - started;
      const usage = { input: res.usage?.input_tokens, output: res.usage?.output_tokens, reasoning: res.usage?.output_tokens_details?.reasoning_tokens };
      try {
        const out = parseStructuredResponse(res, MemoryDraftOutput);
        const { suggestion } = validateDraft(out, input.userAliases);
        results.push({ ...row, outcome: "ok", ms, usage, ...suggestion, words: suggestion.body.split(/\s+/).length });
      } catch (e) {
        results.push({ ...row, outcome: `${e.code ?? "error"}${e.reason ? `:${e.reason}` : ""}`, ms, usage });
      }
    } catch (e) {
      results.push({ ...row, outcome: `apiError:${e.status ?? e.message}`, ms: Date.now() - started });
    }
    const last = results[results.length - 1];
    console.log(`${c.id.padEnd(22)} ${v.prompt} ${v.model} ${v.effort.padEnd(7)} → ${last.outcome}${last.words ? ` (${last.words} words)` : ""}`);
  }
}

// ── Write ────────────────────────────────────────────────────────────────────
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const outDir = join(root, "eval-results", stamp);
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "results.json"), JSON.stringify(results, null, 2));

const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const key = {};
let md = `# Blind draft review (${stamp})\n\nScore each draft 0–2 per rubric row (invented details, kept facts, confirmed answers, feelings, reads as a story, ending, title). Open key.json only after scoring.\n`;
for (const c of conversations) {
  md += `\n## ${c.id}\n\n_${c.aims}_\n\n` + c.messages.map(([r, t, p]) => `> **${r === "user" ? "User" : "Memora"}:** ${t}${p?.length ? ` _(photo ${p.join(", ")})_` : ""}`).join("\n>\n") + "\n";
  const rows = results.filter((r) => r.conversation === c.id).sort(() => Math.random() - 0.5);
  key[c.id] = {};
  rows.forEach((r, i) => {
    const L = letters[i];
    key[c.id][L] = `${r.prompt} · ${r.model} · ${r.effort}`;
    md += `\n### ${L}\n\n` + (r.outcome === "ok"
      ? `**${r.title}**\n\n${r.body}\n\n` +
        (r.reflection !== undefined ? `_Memora's reflection:_ ${r.reflection ?? "—"}\n\n_Follow-up:_ ${r.followUpQuestion ?? "—"}\n\n` : "") +
        `Emotions: ${r.emotions.join(", ") || "—"} · Tags: ${r.tags.map((t) => `#${t}`).join(" ") || "—"}\n`
      : `_${r.outcome}_\n`);
  });
}
writeFileSync(join(outDir, "blind.md"), md);
writeFileSync(join(outDir, "key.json"), JSON.stringify(key, null, 2));

const ok = results.filter((r) => r.outcome === "ok");
console.log(`\nDone: ${ok.length}/${results.length} ok. Incomplete: ${results.filter((r) => String(r.outcome).includes("incomplete")).length}.`);
console.log(`Wrote ${join("eval-results", stamp)}/blind.md (score this), results.json and key.json`);
