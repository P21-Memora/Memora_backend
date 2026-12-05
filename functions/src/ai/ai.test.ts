import { test } from "node:test";
import assert from "node:assert/strict";
import { assertStrictCompatible, obj, str } from "./strictSchema.ts";
import * as Draft from "./memoryDraft.ts";
import * as Ins from "./monthlyInsights.ts";
import { buildStructuredRequest, parseStructuredResponse } from "./responses.ts";
import { modelConfig, PROMPT_VERSIONS } from "./config.ts";
import { MemoraFailure } from "../lib/failure.ts";
import { EMOTIONS } from "../contracts/enums.ts";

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
  assert.equal(PROMPT_VERSIONS.memoryDraft, "memoryDraft@4");
  assert.equal(PROMPT_VERSIONS.chat, "chat@2");
});

// ── Draft ──
const msgs = [
  { id: "A", role: "user" as const, text: "I was terrified before my capstone presentation", photoIds: ["old1", "ph1"] },
  { id: "B", role: "assistant" as const, text: "How did it go?", photoIds: [] },
  { id: "C", role: "user" as const, text: "Afterward I felt proud. I underestimated myself.", photoIds: ["ph2"] },
];
// ph1 and ph2 are sent to the model; old1 is not (only the newest photos are sent).
const draftIn = Draft.buildDraftInput({ experienceDate: "2026-09-12", messages: msgs, sentPhotoIds: ["ph1", "ph2"], existingTags: ["school", "travel"] });
const goodDraft = {
  status: "ok" as const, title: " A Day I Surprised Myself ", body: "I felt nervous before my presentation…",
  emotions: ["proud", "anxious", "proud"] as any, tags: ["#School", "Public Speaking!", "school", "growth", "x-"],
  reflection: "  You were nervous before and proud after.  ", followUpQuestion: "", evidenceMessageIds: ["m1", "m3"],
};

test("draft input aliases IDs and wraps the conversation as data", () => {
  assert.match(draftIn.text, /<conversation>/);
  assert.ok(!draftIn.text.includes('"A"'));
  assert.match(draftIn.text, /"id":"m1".*"photos":\["p1"\],"photosNotShown":1/);
  assert.match(draftIn.text, /"id":"m3".*"photos":\["p2"\]/);
  assert.deepEqual(draftIn.photos, [{ id: "ph1", label: "Photo p1, sent with m1:" }, { id: "ph2", label: "Photo p2, sent with m3:" }]);
  assert.match(draftIn.text, /<existing_tags>school, travel<\/existing_tags>/);
});

test("valid draft is normalized and evidence mapped to real IDs", () => {
  const r = Draft.validateDraft(goodDraft, draftIn.userAliases);
  assert.equal(r.suggestion.title, "A Day I Surprised Myself");
  assert.deepEqual(r.suggestion.emotions, ["proud", "anxious"]);
  assert.deepEqual(r.suggestion.tags, ["school", "public-speaking", "growth"]); // normalized, deduped, capped at 3
  assert.deepEqual(r.evidenceMessageIds, ["A", "C"]);
  assert.equal(r.suggestion.reflection, "You were nervous before and proud after."); // trimmed
  assert.equal(r.suggestion.followUpQuestion, null); // empty → null
});

test("reflection and follow-up: too long is dropped, not a failed draft", () => {
  const r = Draft.validateDraft({ ...goodDraft, reflection: "x".repeat(301), followUpQuestion: " Who was there with you? " }, draftIn.userAliases);
  assert.equal(r.suggestion.reflection, null);
  assert.equal(r.suggestion.followUpQuestion, "Who was there with you?");
  assert.equal(Draft.validateDraft({ ...goodDraft, followUpQuestion: "?".repeat(161) }, draftIn.userAliases).suggestion.followUpQuestion, null);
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
const counts = (n: number, tags: Record<string, number>) =>
  ({ sourceRevision: 1, savedMemoryCount: n, emotions: zero(EMOTIONS), tags });
const mem = (id: string, tags: string[]) => ({ id, experienceDate: "2026-09-01", title: "t", body: "b", emotions: ["calm" as const], tags });
const curMems = [mem("x1", ["school"]), mem("x2", ["school", "family"]), mem("x3", ["family"])];
const prevMems = [mem("y1", ["family"]), mem("y2", ["family"]), mem("y3", ["travel"])];

const withPrev = Ins.buildInsightsInput({
  period: "Month: 2026-09", counts: counts(3, { school: 2, family: 2 }), memories: curMems,
  previous: { counts: counts(3, { family: 2, travel: 1 }), memories: prevMems },
});
const goodIns = {
  summaryTitle: "A busy month", summaryBody: "You kept three memories.",
  emotionalSummary: { text: "Calm appeared often.", evidenceMemoryIds: ["r1", "r3"] },
  comparison: { text: "Family featured in both months.", evidenceMemoryIds: ["r3", "p1"] },
};

test("insights input: comparison allowed only with ≥3 memories in both months", () => {
  assert.equal(withPrev.ctx.comparisonAllowed, true);
  assert.match(withPrev.text, /<memories month="previous">/);
  assert.match(withPrev.text, /"tags":\{"school":2,"family":2\}/);
  const sparse = Ins.buildInsightsInput({ period: "Month: 2026-09", counts: counts(2, { family: 2 }), memories: curMems.slice(0, 2), previous: { counts: counts(3, {}), memories: prevMems } });
  assert.equal(sparse.ctx.comparisonAllowed, false);
  assert.doesNotMatch(sparse.text, /month="previous"/);
});

test("valid insights map aliases back to memory IDs", () => {
  const n = Ins.validateInsights(goodIns, withPrev.ctx);
  assert.deepEqual(n.comparison!.evidenceMemoryIds, ["x3", "y1"]);
  assert.deepEqual(n.emotionalSummary.evidenceMemoryIds, ["x1", "x3"]);
});

test("insights rejections", () => {
  const v = (o: object, ctx = withPrev.ctx) => () => Ins.validateInsights({ ...goodIns, ...o } as any, ctx);
  assert.throws(v({ emotionalSummary: { text: "x", evidenceMemoryIds: ["p1"] } }), fails("aiInvalidOutput", "emotionalSummary.unknownEvidence"));
  assert.throws(v({ comparison: goodIns.comparison }, { ...withPrev.ctx, comparisonAllowed: false }), fails("aiInvalidOutput", "comparisonNotAllowed"));
  assert.throws(v({ summaryTitle: "" }), fails("aiInvalidOutput", "summaryTitle"));
});

// ── Responses API ──
test("request body is strict, store:false, labelled images as data URLs in order", () => {
  const body = buildStructuredRequest({ config: { model: "m", maxOutputTokens: 10 }, instructions: "i", inputText: "t",
    images: [{ label: "Photo p1, sent with m1:", dataUrl: "data:image/jpeg;base64,AAA" }, { dataUrl: "data:image/jpeg;base64,BBB" }],
    schemaName: "memory_draft", schema: Draft.MEMORY_DRAFT_JSON_SCHEMA });
  assert.equal(body.store, false);
  assert.equal(body.text.format.strict, true);
  const c = body.input[0].content as any[];
  assert.deepEqual(c.map((x) => x.type), ["input_text", "input_text", "input_image", "input_image"]);
  assert.equal(c[1].text, "Photo p1, sent with m1:");
  assert.equal(c[2].image_url, "data:image/jpeg;base64,AAA");
  assert.equal(c[3].image_url, "data:image/jpeg;base64,BBB");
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

test("reasoning effort comes from env; unknown values are ignored", async () => {
  const { reasoningOption } = await import("./client.ts");
  assert.deepEqual(reasoningOption("CHAT", { CHAT_REASONING_EFFORT: "low" }), { reasoning: { effort: "low" } });
  assert.deepEqual(reasoningOption("MEMORY", { MEMORY_REASONING_EFFORT: " None " }), { reasoning: { effort: "none" } });
  assert.deepEqual(reasoningOption("INSIGHTS", { INSIGHTS_REASONING_EFFORT: "turbo" }), {});
  assert.deepEqual(reasoningOption("CHAT", {}), {});
});

test("memory IDs written into Insights text are removed before saving", () => {
  assert.equal(Ins.stripAliases("Your capstone and first 10K (r21, r8, r1, r5). Family meals (r20, r17 and r9)."),
    "Your capstone and first 10K. Family meals.");
  assert.equal(Ins.stripAliases("Pride appeared in r1 and r3, more than last month [p2]."), "Pride appeared in, more than last month.");
  assert.equal(Ins.stripAliases("Running and rest were both there."), "Running and rest were both there.");
  assert.equal(Ins.stripAliases("Proud (R4)."), "Proud.");
  const n = Ins.validateInsights({ ...goodIns, summaryBody: "You kept three memories (r1, r2, r3)." }, withPrev.ctx);
  assert.equal(n.summaryBody, "You kept three memories.");
  assert.deepEqual(n.emotionalSummary.evidenceMemoryIds, ["x1", "x3"]); // evidence is still kept
});
