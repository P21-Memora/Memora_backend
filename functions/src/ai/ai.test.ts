import { test } from "node:test";
import assert from "node:assert/strict";
import { assertStrictCompatible, obj, str } from "./strictSchema.ts";
import * as Draft from "./memoryDraft.ts";
import * as Ins from "./monthlyInsights.ts";
import { buildStructuredRequest, parseStructuredResponse } from "./responses.ts";
import { modelConfig, PROMPT_VERSIONS } from "./config.ts";
import { MemoraFailure } from "../lib/failure.ts";
import { EMOTIONS, LIFE_AREAS } from "../contracts/enums.ts";

const fails = (c: string, reason?: string) => (e: unknown) =>
  e instanceof MemoraFailure && e.code === c && (reason === undefined || e.reason === reason);

test("output schemas are strict-mode compatible and match the zod parsers", () => {
  assertStrictCompatible(Draft.MEMORY_DRAFT_JSON_SCHEMA);
  assertStrictCompatible(Ins.INSIGHTS_JSON_SCHEMA);
  const keys = (s: any) => Object.keys(s.properties).sort();
  assert.deepEqual(keys(Draft.MEMORY_DRAFT_JSON_SCHEMA), Object.keys(Draft.MemoryDraftOutput.shape).sort());
  assert.deepEqual(keys(Ins.INSIGHTS_JSON_SCHEMA), Object.keys(Ins.InsightsOutput.shape).sort());
  assert.throws(() => assertStrictCompatible({ ...obj({ a: str() }), required: [] }), /must be required/);
  assert.throws(() => assertStrictCompatible(obj({ a: { type: "string", maxLength: 3 } })), /maxLength/);
});

test("model config comes from env", () => {
  assert.deepEqual(modelConfig("memoryDraft", { MEMORY_MODEL: "model-x" }), { model: "model-x", maxOutputTokens: 1500 });
  assert.throws(() => modelConfig("chat", {}), /CHAT_MODEL/);
  assert.equal(PROMPT_VERSIONS.memoryDraft, "memoryDraft@1");
});

// ── Draft ──
const msgs = [
  { id: "A", role: "user" as const, text: "I was terrified before my capstone presentation", photoCount: 0 },
  { id: "B", role: "assistant" as const, text: "How did it go?", photoCount: 0 },
  { id: "C", role: "user" as const, text: "Afterward I felt proud. I underestimated myself.", photoCount: 1 },
];
const draftIn = Draft.buildDraftInput({ experienceDate: "2026-09-12", responseStyle: "briefDirect", messages: msgs });
const goodDraft = {
  status: "ok" as const, title: " A Day I Surprised Myself ", body: "I felt nervous before my presentation…",
  emotions: ["proud", "anxious", "proud"] as any, lifeAreas: ["personalGrowth", "schoolCareer"] as any, evidenceMessageIds: ["m1", "m3"],
};

test("draft input aliases IDs and wraps the conversation as data", () => {
  assert.match(draftIn.text, /<conversation>/);
  assert.ok(!draftIn.text.includes('"A"'));
  assert.match(draftIn.text, /"id":"m3".*"photos":1/);
});

test("valid draft is normalized and evidence mapped to real IDs", () => {
  const r = Draft.validateDraft(goodDraft, draftIn.userAliases);
  assert.equal(r.suggestion.title, "A Day I Surprised Myself");
  assert.deepEqual(r.suggestion.emotions, ["proud", "anxious"]);
  assert.deepEqual(r.suggestion.lifeAreas, ["schoolCareer", "personalGrowth"]);
  assert.deepEqual(r.evidenceMessageIds, ["A", "C"]);
});

test("draft rejections", () => {
  const v = (o: object) => () => Draft.validateDraft({ ...goodDraft, ...o }, draftIn.userAliases);
  assert.throws(v({ status: "insufficientContent" }), fails("notEnoughContent"));
  assert.throws(v({ evidenceMessageIds: ["m2"] }), fails("aiInvalidOutput", "unknownEvidence")); // assistant msg
  assert.throws(v({ evidenceMessageIds: ["m9"] }), fails("aiInvalidOutput", "unknownEvidence")); // invented
  assert.throws(v({ evidenceMessageIds: [] }), fails("aiInvalidOutput", "evidenceCount"));
  assert.throws(v({ title: "x".repeat(121) }), fails("aiInvalidOutput", "title"));
  assert.throws(v({ body: "  " }), fails("aiInvalidOutput", "body"));
  assert.throws(v({ emotions: EMOTIONS.slice(0, 5) }), fails("aiInvalidOutput", "tooManyEmotions"));
});

// ── Insights ──
const zero = (keys: readonly string[]) => Object.fromEntries(keys.map((k) => [k, 0])) as any;
const counts = (n: number, areas: Record<string, number>) =>
  ({ sourceRevision: 1, savedMemoryCount: n, emotions: zero(EMOTIONS), lifeAreas: { ...zero(LIFE_AREAS), ...areas } });
const mem = (id: string, lifeAreas: any[]) => ({ id, experienceDate: "2026-09-01", title: "t", body: "b", emotions: ["calm" as const], lifeAreas });
const curMems = [mem("x1", ["schoolCareer"]), mem("x2", ["schoolCareer", "family"]), mem("x3", ["family"])];
const prevMems = [mem("y1", ["family"]), mem("y2", ["family"]), mem("y3", ["experiences"])];

const withPrev = Ins.buildInsightsInput({
  month: "2026-09", counts: counts(3, { schoolCareer: 2, family: 2 }), memories: curMems,
  previous: { counts: counts(3, { family: 2, experiences: 1 }), memories: prevMems },
});
const goodIns = {
  summaryTitle: "A busy month", summaryBody: "You kept three memories.",
  emotionalSummary: { text: "Calm appeared often.", evidenceMemoryIds: ["r1", "r3"] },
  comparison: { text: "Family featured in both months.", evidenceMemoryIds: ["r3", "p1"] },
  areaSummaries: [
    { lifeArea: "schoolCareer" as const, text: "Projects.", evidenceMemoryIds: ["r1", "r2"] },
    { lifeArea: "family" as const, text: "Dinners.", evidenceMemoryIds: ["r2", "r3"] },
  ],
};

test("insights input: comparison allowed only with ≥3 memories in both months", () => {
  assert.equal(withPrev.ctx.comparisonAllowed, true);
  assert.match(withPrev.text, /<memories month="previous">/);
  const sparse = Ins.buildInsightsInput({ month: "2026-09", counts: counts(2, { family: 2 }), memories: curMems.slice(0, 2), previous: { counts: counts(3, {}), memories: prevMems } });
  assert.equal(sparse.ctx.comparisonAllowed, false);
  assert.doesNotMatch(sparse.text, /month="previous"/);
});

test("valid insights map aliases back to memory IDs", () => {
  const n = Ins.validateInsights(goodIns, withPrev.ctx);
  assert.deepEqual(n.comparison!.evidenceMemoryIds, ["x3", "y1"]);
  assert.deepEqual(n.areaSummaries.family!.evidenceMemoryIds, ["x2", "x3"]);
});

test("insights rejections", () => {
  const v = (o: object, ctx = withPrev.ctx) => () => Ins.validateInsights({ ...goodIns, ...o } as any, ctx);
  assert.throws(v({ emotionalSummary: { text: "x", evidenceMemoryIds: ["p1"] } }), fails("aiInvalidOutput", "emotionalSummary.unknownEvidence"));
  assert.throws(v({ areaSummaries: [goodIns.areaSummaries[0]] }), fails("aiInvalidOutput", "missingArea.family"));
  assert.throws(v({ areaSummaries: [...goodIns.areaSummaries, { lifeArea: "experiences", text: "x", evidenceMemoryIds: ["r1"] }] }), fails("aiInvalidOutput", "areaWithoutMemories"));
  assert.throws(v({ areaSummaries: [{ ...goodIns.areaSummaries[0], evidenceMemoryIds: ["r3"] }, goodIns.areaSummaries[1]] }), fails("aiInvalidOutput", "area.schoolCareer.unknownEvidence")); // r3 not in schoolCareer
  assert.throws(v({ comparison: goodIns.comparison }, { ...withPrev.ctx, comparisonAllowed: false }), fails("aiInvalidOutput", "comparisonNotAllowed"));
  assert.throws(v({ summaryTitle: "" }), fails("aiInvalidOutput", "summaryTitle"));
});

// ── Responses API ──
test("request body is strict, store:false, images as data URLs", () => {
  const body = buildStructuredRequest({ config: { model: "m", maxOutputTokens: 10 }, instructions: "i", inputText: "t",
    imageDataUrls: ["data:image/jpeg;base64,AAA"], schemaName: "memory_draft", schema: Draft.MEMORY_DRAFT_JSON_SCHEMA });
  assert.equal(body.store, false);
  assert.equal(body.text.format.strict, true);
  assert.equal(body.input[0].content[1].type, "input_image");
});

test("response parsing maps failures to safe codes", () => {
  const ok = { status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(goodDraft) }] }] };
  assert.equal(parseStructuredResponse(ok, Draft.MemoryDraftOutput).status, "ok");
  assert.throws(() => parseStructuredResponse({ status: "incomplete", incomplete_details: { reason: "max_output_tokens" } }, Draft.MemoryDraftOutput), fails("aiInvalidOutput", "incomplete:max_output_tokens"));
  assert.throws(() => parseStructuredResponse({ status: "completed", output: [{ type: "message", content: [{ type: "refusal", refusal: "no" }] }] }, Draft.MemoryDraftOutput), fails("aiRefused"));
  assert.throws(() => parseStructuredResponse({ status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: "{oops" }] }] }, Draft.MemoryDraftOutput), fails("aiInvalidOutput", "notJson"));
  assert.throws(() => parseStructuredResponse({ status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: '{"status":"ok"}' }] }] }, Draft.MemoryDraftOutput), fails("aiInvalidOutput", "schema"));
  assert.throws(() => parseStructuredResponse({ status: "failed" }, Draft.MemoryDraftOutput), fails("aiUnavailable"));
});
