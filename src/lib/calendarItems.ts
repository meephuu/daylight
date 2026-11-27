import { addDays, differenceInCalendarDays, format, getDaysInMonth, parseISO, startOfWeek } from "date-fns";
import type { CalendarItem, OccurrenceState, OccurrenceStateRow } from "@/lib/db/calendarItems";

/** Weekday index of a "YYYY-MM-DD" date: 0 = Sunday ... 6 = Saturday. */
function weekdayOf(date: string): number {
  return parseISO(date).getDay();
}

/** Day of month an item lands on in the month of `date`, clamped for short months (31st -> 30th/28th). */
function clampedDay(startDay: number, date: Date): number {
  return Math.min(startDay, getDaysInMonth(date));
}

/** Read-only repeats list their days; kept as a Set per item so lookups stay cheap. */
const dateSets = new WeakMap<string[], Set<string>>();
function dateSet(dates: string[]): Set<string> {
  let set = dateSets.get(dates);
  if (!set) {
    set = new Set(dates);
    dateSets.set(dates, set);
  }
  return set;
}

/** Does this item (or one of its repeats) start on `date`? Skipped days are handled separately. */
export function startsOn(item: CalendarItem, date: string): boolean {
  if (date < item.startDate) return false;
  if (item.occurrenceDates !== null) return date === item.startDate || dateSet(item.occurrenceDates).has(date);
  if (item.repeatRule === "none") return date === item.startDate;
  if (item.repeatUntil !== null && date > item.repeatUntil) return false;

  const day = parseISO(date);
  const start = parseISO(item.startDate);
  const every = Math.max(1, item.repeatInterval);
  switch (item.repeatRule) {
    case "weekly": {
      const weekdays = item.repeatWeekdays.length > 0 ? item.repeatWeekdays : [weekdayOf(item.startDate)];
      if (!weekdays.includes(weekdayOf(date))) return false;
      // Every N weeks, counting weeks from Sunday.
      if (every === 1) return true;
      const weeks = Math.round(differenceInCalendarDays(startOfWeek(day), startOfWeek(start)) / 7);
      return weeks % every === 0;
    }
    case "monthly": {
      const months = (day.getFullYear() - start.getFullYear()) * 12 + day.getMonth() - start.getMonth();
      return months % every === 0 && day.getDate() === clampedDay(start.getDate(), day);
    }
    case "yearly":
      // 29 Feb falls back to 28 Feb in non-leap years.
      return (
        (day.getFullYear() - start.getFullYear()) % every === 0 &&
        day.getMonth() === start.getMonth() &&
        day.getDate() === clampedDay(start.getDate(), day)
      );
  }
}

/** How many days after its start a multi-day item still runs (0 for one-day items). */
export function spanDays(item: CalendarItem): number {
  if (item.endDate === null || item.endDate <= item.startDate) return 0;
  return Math.min(366, differenceInCalendarDays(parseISO(item.endDate), parseISO(item.startDate)));
}

/** The day the occurrence covering `date` started on, or null when the item isn't on `date`. */
export function instanceStartFor(item: CalendarItem, date: string): string | null {
  const span = spanDays(item);
  if (span === 0) return startsOn(item, date) ? date : null;
  const day = parseISO(date);
  for (let back = 0; back <= span; back += 1) {
    const candidate = back === 0 ? date : format(addDays(day, -back), "yyyy-MM-dd");
    if (startsOn(item, candidate)) return candidate;
  }
  return null;
}

/** Does this item (or one of its repeats) fall on `date`, counting every day of multi-day items? */
export function occursOn(item: CalendarItem, date: string): boolean {
  return instanceStartFor(item, date) !== null;
}

export interface Occurrence {
  item: CalendarItem;
  /** The day this occurrence is shown on, "YYYY-MM-DD". */
  date: string;
  /** The day this occurrence started (differs from `date` on the later days of a multi-day item). */
  instanceDate: string;
  /** "done" for a ticked-off reminder; skipped occurrences are never returned. */
  state: OccurrenceState | null;
}

export function stateKey(itemId: number, date: string): string {
  return `${itemId}|${date}`;
}

export function stateMap(rows: OccurrenceStateRow[]): Map<string, OccurrenceState> {
  return new Map(rows.map((row) => [stateKey(row.itemId, row.date), row.state]));
}

/** Everything happening on `date`, skipped days left out. */
export function occurrencesOn(
  items: CalendarItem[],
  date: string,
  states: Map<string, OccurrenceState>,
): Occurrence[] {
  const result: Occurrence[] = [];
  for (const item of items) {
    const instanceDate = instanceStartFor(item, date);
    if (instanceDate === null) continue;
    const state = states.get(stateKey(item.id, instanceDate)) ?? null;
    if (state === "skipped") continue;
    result.push({ item, date, instanceDate, state });
  }
  return result;
}

/** "HH:MM" -> minutes after midnight, or null. */
export function timeToMinutes(time: string | null): number | null {
  if (time === null) return null;
  const match = /^(\d{2}):(\d{2})$/.exec(time);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  return hours * 60 + minutes;
}

export function minutesToTime(minutes: number): string {
  const hours = Math.floor(minutes / 60) % 24;
  return `${String(hours).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

/** "09:00" or "09:00 – 10:30"; null for all-day items. */
export function formatTimeRange(startTime: string | null, endTime: string | null): string | null {
  if (startTime === null) return null;
  return endTime === null ? startTime : `${startTime} – ${endTime}`;
}

export const DEFAULT_EVENT_COLOR = "#3b82f6";

export const REPEAT_LABELS: Record<CalendarItem["repeatRule"], string> = {
  none: "Does not repeat",
  weekly: "Weekly",
  monthly: "Monthly",
  yearly: "Yearly",
};

/** "week" / "month" / "year", for "Every 2 weeks". */
export const REPEAT_UNITS: Record<Exclude<CalendarItem["repeatRule"], "none">, string> = {
  weekly: "week",
  monthly: "month",
  yearly: "year",
};
