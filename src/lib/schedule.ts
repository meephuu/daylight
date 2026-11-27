import { occurrencesOn, spanDays, timeToMinutes, type Occurrence } from "@/lib/calendarItems";
import type { CalendarItem, OccurrenceState } from "@/lib/db/calendarItems";
import type { Holiday } from "@/lib/db/icloud";
import type { Task, TaskPriority } from "@/lib/db/tasks";

export type EntryKind = "task" | "event" | "reminder" | "holiday";
/** What the "add" chooser can make (holidays come from the feed). */
export type AddableKind = Exclude<EntryKind, "holiday">;

/** One thing happening on one day: a task, an event or a reminder, in a common shape. */
export interface ScheduleEntry {
  /** Unique across kinds and days, e.g. "task-12" or "item-3-2026-10-26". */
  key: string;
  kind: EntryKind;
  title: string;
  date: string;
  startTime: string | null;
  endTime: string | null;
  /** Identity colour: a task's priority colour, or an event / reminder's chosen colour. */
  color: string;
  /** Tasks only: the colour of the task's project (null when it has none). */
  projectColor: string | null;
  done: boolean;
  task?: Task;
  occurrence?: Occurrence;
  holiday?: Holiday;
  /** Tasks and one-off items can be dragged to another day; one occurrence of a series cannot. */
  draggable: boolean;
}

/** Same three colours the Tasks page uses for priority dots. */
export const PRIORITY_COLORS: Record<TaskPriority, string> = {
  high: "#ef4444",
  medium: "#f59e0b",
  low: "#94a3b8",
};

export const ENTRY_KIND_LABELS: Record<EntryKind, string> = {
  task: "Task",
  event: "Event",
  reminder: "Reminder",
  holiday: "Holiday",
};

const KIND_ORDER: Record<EntryKind, number> = { holiday: -1, event: 0, reminder: 1, task: 2 };

/** Holidays have no colour of their own; their dot is the quiet ink. */
export const HOLIDAY_COLOR = "var(--muted-foreground)";

export function taskEntry(task: Task, date: string, projectColor: string | null = null): ScheduleEntry {
  return {
    key: `task-${task.id}`,
    kind: "task",
    title: task.title,
    date,
    startTime: task.dueTime,
    endTime: null,
    color: PRIORITY_COLORS[task.priority],
    projectColor,
    done: task.status === "done",
    task,
    draggable: true,
  };
}

/**
 * The hours an occurrence takes on the day it is shown: a timed item spanning several days runs from its
 * start to midnight on the first day, all day in between, and from midnight to its end on the last.
 */
function timesOnDay(occurrence: Occurrence): { startTime: string | null; endTime: string | null } {
  const { item, date, instanceDate } = occurrence;
  const span = spanDays(item);
  if (span === 0 || item.startTime === null) return { startTime: item.startTime, endTime: item.endTime };
  const first = date === instanceDate;
  const lastDay = new Date(`${instanceDate}T00:00:00`);
  lastDay.setDate(lastDay.getDate() + span);
  const isLast = date === `${lastDay.getFullYear()}-${String(lastDay.getMonth() + 1).padStart(2, "0")}-${String(lastDay.getDate()).padStart(2, "0")}`;
  if (first) return { startTime: item.startTime, endTime: "23:59" };
  if (isLast) return { startTime: "00:00", endTime: item.endTime };
  return { startTime: null, endTime: null };
}

export function occurrenceEntry(occurrence: Occurrence): ScheduleEntry {
  const { item, date, state } = occurrence;
  return {
    key: `item-${item.id}-${date}`,
    kind: item.kind,
    title: item.title,
    date,
    ...timesOnDay(occurrence),
    color: item.color,
    projectColor: null,
    done: state === "done",
    occurrence,
    draggable: item.repeatRule === "none" && !item.readOnly,
  };
}

export function holidayEntry(holiday: Holiday): ScheduleEntry {
  return {
    key: `holiday-${holiday.date}-${holiday.name}`,
    kind: "holiday",
    title: holiday.name,
    date: holiday.date,
    startTime: null,
    endTime: null,
    color: HOLIDAY_COLOR,
    projectColor: null,
    done: false,
    holiday,
    draggable: false,
  };
}

/** Timed entries first (by time), then all-day ones; ties by kind and title. */
export function compareEntries(a: ScheduleEntry, b: ScheduleEntry): number {
  const aTime = timeToMinutes(a.startTime);
  const bTime = timeToMinutes(b.startTime);
  if (aTime !== bTime) {
    if (aTime === null) return 1;
    if (bTime === null) return -1;
    return aTime - bTime;
  }
  const byKind = KIND_ORDER[a.kind] - KIND_ORDER[b.kind];
  return byKind !== 0 ? byKind : a.title.localeCompare(b.title);
}

/** Tasks due on `date` plus events, reminders and holidays on it, in display order. */
export function entriesForDate(
  date: string,
  tasks: Task[],
  items: CalendarItem[],
  states: Map<string, OccurrenceState>,
  projectColors: Map<number, string> = new Map(),
  holidays: Holiday[] = [],
): ScheduleEntry[] {
  const entries: ScheduleEntry[] = [];
  for (const holiday of holidays) {
    if (holiday.date === date) entries.push(holidayEntry(holiday));
  }
  for (const task of tasks) {
    if (task.dueDate !== date) continue;
    const projectColor = task.projectId === null ? null : (projectColors.get(task.projectId) ?? null);
    entries.push(taskEntry(task, date, projectColor));
  }
  for (const occurrence of occurrencesOn(items, date, states)) {
    entries.push(occurrenceEntry(occurrence));
  }
  return entries.sort(compareEntries);
}

/** Entries for every date in `dates`, keyed by date. */
export function entriesByDate(
  dates: string[],
  tasks: Task[],
  items: CalendarItem[],
  states: Map<string, OccurrenceState>,
  projectColors: Map<number, string> = new Map(),
  holidays: Holiday[] = [],
): Map<string, ScheduleEntry[]> {
  const holidaysByDate = new Map<string, Holiday[]>();
  for (const holiday of holidays) {
    const list = holidaysByDate.get(holiday.date);
    if (list) list.push(holiday);
    else holidaysByDate.set(holiday.date, [holiday]);
  }
  const tasksByDate = new Map<string, Task[]>();
  for (const task of tasks) {
    if (task.dueDate === null) continue;
    const list = tasksByDate.get(task.dueDate);
    if (list) list.push(task);
    else tasksByDate.set(task.dueDate, [task]);
  }
  return new Map(
    dates.map((date) => [
      date,
      entriesForDate(date, tasksByDate.get(date) ?? [], items, states, projectColors, holidaysByDate.get(date) ?? []),
    ]),
  );
}
