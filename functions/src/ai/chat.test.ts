import { test } from "node:test";
import assert from "node:assert/strict";
import { chatInstructions, GOAL_FOCUS, STYLE_TEXT } from "./chat.ts";
import { hasEnoughContent, MIN_USER_CHARS } from "../handlers/generateMemoryDraft.ts";

test("chat@2 uses the style and only the picked goals' focus", () => {
  const p = chatInstructions({ displayName: "Lucas", goals: ["reflectEmotions", "exploreIdeas"], responseStyle: "briefDirect" }, "2026-12-03");
  assert.ok(p.includes(`Tone: ${STYLE_TEXT.briefDirect}`));
  assert.ok(p.includes(`- ${GOAL_FOCUS.reflectEmotions}`));
  assert.ok(p.includes(`- ${GOAL_FOCUS.exploreIdeas}`));
  assert.ok(!p.includes(GOAL_FOCUS.rememberMoments));
  assert.ok(p.includes("Their name is Lucas"));
  assert.ok(p.endsWith("Today's date for the user: 2026-12-03."));
});

test("chat@2 without goals or name: default focus and no stray blank line", () => {
  const p = chatInstructions({ displayName: null, goals: [], responseStyle: "gentleSupportive" }, "2026-12-03");
  assert.ok(p.includes("- Help them recall and describe the experience."));
  assert.ok(!p.includes("Their name is"));
  assert.ok(!p.includes("\n\n\n"));
  assert.match(p, /describe the experience\.\nToday's date/);
});

test("the three styles are different instructions", () => {
  assert.equal(new Set(Object.values(STYLE_TEXT)).size, 3);
});

test("hasEnoughContent: greetings don't count, threshold is MIN_USER_CHARS letters/digits", () => {
  assert.equal(hasEnoughContent(["hi", "thanks!", "ok"]), false);
  assert.equal(hasEnoughContent(["I went for a walk today."]), false); // < MIN_USER_CHARS
  assert.equal(hasEnoughContent(["a".repeat(MIN_USER_CHARS - 1)]), false);
  assert.equal(hasEnoughContent(["a".repeat(MIN_USER_CHARS)]), true);
  assert.equal(hasEnoughContent(["hello", "a".repeat(MIN_USER_CHARS / 2), "b".repeat(MIN_USER_CHARS / 2)]), true);
});
