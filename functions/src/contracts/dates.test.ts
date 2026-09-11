import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as D from "./dates.ts";

const cases = JSON.parse(readFileSync(new URL("./fixtures/date-cases.json", import.meta.url), "utf8"));

test("localDateOf", () => {
  for (const c of cases.localDateOf)
    assert.equal(D.localDateOf(new Date(c.instant), c.timeZone), c.expected, JSON.stringify(c));
});
test("isValidCalendarDate", () => {
  for (const s of cases.validCalendarDates) assert.ok(D.isValidCalendarDate(s), s);
  for (const s of cases.invalidCalendarDates) assert.ok(!D.isValidCalendarDate(s), s);
});
test("monthOf", () => {
  for (const c of cases.monthOf) assert.equal(D.monthOf(c.date), c.expected);
  assert.throws(() => D.monthOf("2026-02-30"));
});
test("addMonths / addDays", () => {
  for (const c of cases.addMonths) assert.equal(D.addMonths(c.month, c.delta), c.expected, JSON.stringify(c));
  for (const c of cases.addDays) assert.equal(D.addDays(c.date, c.delta), c.expected, JSON.stringify(c));
});
test("validateExperienceDate", () => {
  for (const c of cases.validateExperienceDate) {
    const r = D.validateExperienceDate(c.date, new Date(c.now), c.timeZone);
    assert.equal(r.ok, c.ok, JSON.stringify(c));
    if (!r.ok) assert.equal(r.reason, c.reason);
  }
});
test("monthsToInvalidate", () => {
  for (const c of cases.monthsToInvalidate)
    assert.deepEqual(D.monthsToInvalidate(c.from, c.to), c.expected, JSON.stringify(c));
});
