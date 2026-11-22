/**
 * Insights periods other than a month (months keep monthlyInsights, 05-revisions.md).
 * Spec: docs/contracts/01-data-model.md (periodInsights).
 *
 *   week — 7 days from `start` (the app sends the first day of its locale's week)
 *   year — `start` = YYYY-01-01, through YYYY-12-31
 *   all  — every kept memory; `start` = null
 */
import { addDays, isValidCalendarDate, type CalendarDateString } from "./dates.ts";
import type { InsightsPeriodKind } from "./enums.ts";

export interface DateRange { start: CalendarDateString; end: CalendarDateString }

export interface Period {
  kind: InsightsPeriodKind;
  start: CalendarDateString | null;
  /** null = no limit (all time) */
  range: DateRange | null;
  /** The period before it (for the comparison); null for all time. */
  previous: DateRange | null;
  /** periodInsights document ID: week-YYYY-MM-DD, year-YYYY, all */
  docId: string;
}

/** True when `start` fits `kind` (also enforced by GetPeriodInsightsRequest). */
export function isValidPeriodStart(kind: InsightsPeriodKind, start: string | null): boolean {
  if (kind === "all") return start === null;
  if (start === null || !isValidCalendarDate(start)) return false;
  return kind === "year" ? start.endsWith("-01-01") : true;
}

export function resolvePeriod(kind: InsightsPeriodKind, start: CalendarDateString | null): Period {
  if (!isValidPeriodStart(kind, start)) throw new Error(`invalid ${kind} start: ${start}`);
  switch (kind) {
    case "week": {
      const s = start!;
      return {
        kind, start: s,
        range: { start: s, end: addDays(s, 6) },
        previous: { start: addDays(s, -7), end: addDays(s, -1) },
        docId: `week-${s}`,
      };
    }
    case "year": {
      const y = Number(start!.slice(0, 4));
      const yr = (n: number) => String(n).padStart(4, "0");
      return {
        kind, start: start!,
        range: { start: `${yr(y)}-01-01`, end: `${yr(y)}-12-31` },
        previous: { start: `${yr(y - 1)}-01-01`, end: `${yr(y - 1)}-12-31` },
        docId: `year-${yr(y)}`,
      };
    }
    case "all":
      return { kind, start: null, range: null, previous: null, docId: "all" };
  }
}

/** Human label for the model input. */
export function periodLabel(p: Period, firstDate?: string, lastDate?: string): string {
  switch (p.kind) {
    case "week": return `The week of ${p.range!.start} to ${p.range!.end}`;
    case "year": return `The year ${p.range!.start.slice(0, 4)}`;
    case "all": return firstDate && lastDate ? `All time (${firstDate} to ${lastDate})` : "All time";
  }
}
