import { addDays, differenceInCalendarDays, format, parseISO } from "date-fns";
import { instanceStartFor, startsOn, stateKey } from "@/lib/calendarItems";
import type { CalendarItem, OccurrenceState } from "@/lib/db/calendarItems";

/**
 * The chosen countdowns live in the settings table as a comma separated list. A bare number is a task
 * (the original format, e.g. "4,12"), "e" + number is a calendar event or reminder (e.g. "4,e7").
 */
export const COUNTDOWN_KEY = "countdown_task_ids";

/** How many countdowns the panel can show at once. */
export const MAX_COUNTDOWN_TASKS = 4;

export type CountdownRef = { kind: "task"; id: number } | { kind: "event"; id: number };

export function countdownRefKey(ref: CountdownRef): string {
  return ref.kind === "task" ? String(ref.id) : `e${ref.id}`;
}

export function parseCountdownIds(raw: string | undefined): CountdownRef[] {
  if (!raw) return [];
  const refs: CountdownRef[] = [];
  const seen = new Set<string>();
  for (const part of raw.split(",")) {
    const match = /^(e?)(\d+)$/.exec(part.trim());
    if (!match) continue;
    const id = Number(match[2]);
    if (!Number.isSafeInteger(id) || id <= 0) continue;
    const ref: CountdownRef = match[1] === "e" ? { kind: "event", id } : { kind: "task", id };
    const key = countdownRefKey(ref);
    if (seen.has(key)) continue;
    seen.add(key);
    refs.push(ref);
  }
  return refs.slice(0, MAX_COUNTDOWN_TASKS);
}

export function serializeCountdownIds(refs: CountdownRef[]): string {
  return refs.map(countdownRefKey).join(",");
}

/** Whole calendar days from `today` to `dueDate` (both "YYYY-MM-DD"); negative once overdue. */
export function daysUntil(dueDate: string, today: string): number {
  return differenceInCalendarDays(parseISO(dueDate), parseISO(today));
}

export type CountdownTone = "overdue" | "today" | "soon" | "later";

/** "soon" is the last 3 days; it is what turns the number amber. */
export function countdownTone(days: number): CountdownTone {
  if (days < 0) return "overdue";
  if (days === 0) return "today";
  return days <= 3 ? "soon" : "later";
}

export function countdownLabel(days: number): string {
  if (days < 0) return Math.abs(days) === 1 ? "day overdue" : "days overdue";
  if (days === 0) return "0 day left";
  return days === 1 ? "day left" : "days left";
}

/**
 * How far along the way to the deadline it is, 0 to 1, counted from the day the task was added.
 * A task added on its due day (or later) is simply "full".
 */
export function elapsedFraction(createdAt: string, dueDate: string, today: string): number {
  const start = createdAt.slice(0, 10);
  const total = differenceInCalendarDays(parseISO(dueDate), parseISO(start));
  if (total <= 0) return 1;
  const passed = differenceInCalendarDays(parseISO(today), parseISO(start));
  return Math.min(1, Math.max(0, passed / total));
}

/** How far ahead (and back) to look for a repeating event's next (and previous) day. */
const SEARCH_DAYS = 800;

export interface EventCountdown {
  /** The day to count down to: today while it is on, else its next day; its last day once it has passed. */
  date: string;
  /** Where the elapsed bar starts: the previous time it happened, or the day it was added. */
  since: string;
  /** Happening today (a one-day event today, or any day of a multi-day one). */
  onNow: boolean;
  /** Over, with no day still to come. */
  passed: boolean;
}

/**
 * Where a calendar item stands for a countdown. `isOn(date)` answers whether a (not skipped) occurrence
 * starts on that date; `coversToday` whether one is running today.
 */
export function eventCountdown(
  item: { startDate: string; createdAt: string; repeatRule: string; occurrenceDates: string[] | null },
  today: string,
  startsOnDay: (date: string) => boolean,
  coversToday: boolean,
): EventCountdown {
  const added = item.createdAt.slice(0, 10);
  const repeats = item.repeatRule !== "none" || (item.occurrenceDates?.length ?? 0) > 0;
  if (!repeats) {
    const since = added < item.startDate ? added : item.startDate;
    return { date: item.startDate, since, onNow: coversToday, passed: !coversToday && item.startDate < today };
  }

  const base = parseISO(today);
  let previous: string | null = null;
  for (let back = 1; back <= SEARCH_DAYS && previous === null; back += 1) {
    const day = format(addDays(base, -back), "yyyy-MM-dd");
    if (day < item.startDate) break;
    if (startsOnDay(day)) previous = day;
  }
  const since = previous ?? (added < item.startDate ? added : item.startDate);
  if (coversToday) return { date: today, since, onNow: true, passed: false };
  for (let ahead = 0; ahead <= SEARCH_DAYS; ahead += 1) {
    const day = format(addDays(base, ahead), "yyyy-MM-dd");
    if (startsOnDay(day)) return { date: day, since, onNow: false, passed: false };
  }
  return { date: previous ?? item.startDate, since, onNow: false, passed: true };
}

/** A calendar item's countdown, with skipped days left out. */
export function calendarItemCountdown(
  item: CalendarItem,
  states: Map<string, OccurrenceState>,
  today: string,
): EventCountdown {
  const skipped = (date: string) => states.get(stateKey(item.id, date)) === "skipped";
  const runningSince = instanceStartFor(item, today);
  return eventCountdown(
    item,
    today,
    (date) => startsOn(item, date) && !skipped(date),
    runningSince !== null && !skipped(runningSince),
  );
}
