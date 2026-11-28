import {
  addDays,
  addMonths,
  addWeeks,
  addYears,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  endOfYear,
  format,
  startOfMonth,
  startOfWeek,
  startOfYear,
} from "date-fns";

export type CalendarMode = "year" | "month" | "week" | "day";

/** The calendar's weeks run Sunday to Saturday. */
const WEEK_OPTIONS = { weekStartsOn: 0 } as const;

export const WEEKDAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** Every day shown for the cursor date: the whole year, the full weeks covering the month, one week, or one day. */
export function getVisibleDays(mode: CalendarMode, cursor: Date): Date[] {
  if (mode === "day") return [cursor];
  if (mode === "year") return eachDayOfInterval({ start: startOfYear(cursor), end: endOfYear(cursor) });
  if (mode === "week") {
    return eachDayOfInterval({
      start: startOfWeek(cursor, WEEK_OPTIONS),
      end: endOfWeek(cursor, WEEK_OPTIONS),
    });
  }
  return eachDayOfInterval({
    start: startOfWeek(startOfMonth(cursor), WEEK_OPTIONS),
    end: endOfWeek(endOfMonth(cursor), WEEK_OPTIONS),
  });
}

export function shiftCursor(mode: CalendarMode, cursor: Date, direction: 1 | -1): Date {
  if (mode === "day") return addDays(cursor, direction);
  if (mode === "year") return addYears(cursor, direction);
  return mode === "month" ? addMonths(cursor, direction) : addWeeks(cursor, direction);
}

export function formatRangeTitle(mode: CalendarMode, days: Date[], cursor: Date): string {
  if (mode === "year") return format(cursor, "yyyy");
  if (mode === "month") return format(cursor, "MMMM yyyy");
  if (mode === "day") return format(cursor, "EEEE, MMMM d");
  const first = days[0];
  const last = days[days.length - 1];
  if (!first || !last) return format(cursor, "MMMM yyyy");
  const sameMonth = first.getMonth() === last.getMonth();
  return `${format(first, "MMM d")} – ${format(last, sameMonth ? "d, yyyy" : "MMM d, yyyy")}`;
}

/** The weeks of one month (Sunday to Saturday), days outside the month as null (the Year view's small months). */
export function monthWeeks(month: Date): (Date | null)[][] {
  const days = eachDayOfInterval({ start: startOfMonth(month), end: endOfMonth(month) });
  const cells: (Date | null)[] = [...Array<null>(days[0].getDay()).fill(null), ...days];
  while (cells.length % 7 !== 0) cells.push(null);
  const weeks: (Date | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

/** The Sunday-to-Saturday week around a date (the Day view's week strip). */
export function weekOf(day: Date): Date[] {
  return eachDayOfInterval({ start: startOfWeek(day, WEEK_OPTIONS), end: endOfWeek(day, WEEK_OPTIONS) });
}
