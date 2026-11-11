/**
 * Memora date rules — SOURCE OF TRUTH. Spec: docs/contracts/06-dates.md
 * Swift mirror: Memora_iOS/Memora_IOS/Contracts/CalendarDate.swift
 *
 * Core rule: an experience date is a CALENDAR DATE ("YYYY-MM-DD"), not an instant.
 * It has no time and no timezone, so it never shifts month when the user travels
 * or changes their profile timezone. experienceMonth is always derived from it.
 *
 * Timezones (IANA, e.g. "America/Toronto") are only used to turn an INSTANT
 * (server timestamp) into a calendar date: default experience date, "today",
 * streak days, current Insights month.
 */

/** "YYYY-MM-DD" */
export type CalendarDateString = string;
/** "YYYY-MM" — also the monthlyInsights document ID. */
export type MonthKey = string;

export const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
export const MONTH_RE = /^(\d{4})-(\d{2})$/;
export const MIN_EXPERIENCE_YEAR = 1900;
export const FALLBACK_TIMEZONE = "UTC";

const pad = (n: number, w = 2) => String(n).padStart(w, "0");

export function isValidTimeZone(tz: unknown): tz is string {
  if (typeof tz !== "string" || tz.length === 0 || tz.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Real calendar date check (rejects 2026-02-30, 2026-13-01, etc.). */
export function isValidCalendarDate(s: unknown): s is CalendarDateString {
  if (typeof s !== "string") return false;
  const m = DATE_RE.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (mo < 1 || mo > 12 || d < 1) return false;
  const daysInMonth = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return d <= daysInMonth;
}

export function isValidMonthKey(s: unknown): s is MonthKey {
  if (typeof s !== "string") return false;
  const m = MONTH_RE.exec(s);
  return !!m && Number(m[2]) >= 1 && Number(m[2]) <= 12;
}

/** The calendar date of an instant in a timezone. Invalid tz → FALLBACK_TIMEZONE. */
export function localDateOf(instant: Date, timeZone: string): CalendarDateString {
  const tz = isValidTimeZone(timeZone) ? timeZone : FALLBACK_TIMEZONE;
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(instant);
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** experienceMonth is ALWAYS derived with this; never accepted from a client. */
export function monthOf(date: CalendarDateString): MonthKey {
  if (!isValidCalendarDate(date)) throw new Error(`invalid calendar date: ${date}`);
  return date.slice(0, 7);
}

export function addMonths(month: MonthKey, delta: number): MonthKey {
  if (!isValidMonthKey(month)) throw new Error(`invalid month key: ${month}`);
  const [y, m] = month.split("-").map(Number);
  const idx = y * 12 + (m - 1) + delta;
  return `${pad(Math.floor(idx / 12), 4)}-${pad((idx % 12) + 1)}`;
}
export const previousMonth = (m: MonthKey) => addMonths(m, -1);
export const nextMonth = (m: MonthKey) => addMonths(m, 1);

export function addDays(date: CalendarDateString, delta: number): CalendarDateString {
  if (!isValidCalendarDate(date)) throw new Error(`invalid calendar date: ${date}`);
  const [y, m, d] = date.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + delta));
  return `${pad(t.getUTCFullYear(), 4)}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

/**
 * Validate a user-chosen experience date.
 * Allowed: MIN_EXPERIENCE_YEAR-01-01 … (today in profile tz + 1 day).
 * The +1 day tolerance absorbs a device clock / timezone mismatch at midnight.
 */
export function validateExperienceDate(
  date: unknown,
  now: Date,
  profileTimeZone: string,
): { ok: true; date: CalendarDateString; month: MonthKey } | { ok: false; reason: string } {
  if (!isValidCalendarDate(date)) return { ok: false, reason: "notACalendarDate" };
  if (date < `${MIN_EXPERIENCE_YEAR}-01-01`) return { ok: false, reason: "tooEarly" };
  const latest = addDays(localDateOf(now, profileTimeZone), 1);
  if (date > latest) return { ok: false, reason: "inFuture" };
  return { ok: true, date, month: monthOf(date) };
}

/**
 * Months whose Insights must be invalidated when a saved memory's month changes
 * (create: from=null, delete: to=null, date move: both). Includes M+1 for each,
 * because M+1's comparison reads M. Sorted, de-duplicated.
 */
export function monthsToInvalidate(from: MonthKey | null, to: MonthKey | null): MonthKey[] {
  const set = new Set<MonthKey>();
  for (const m of [from, to]) if (m) { set.add(m); set.add(nextMonth(m)); }
  return [...set].sort();
}
