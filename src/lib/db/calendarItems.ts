import { z } from "zod";
import { getDb } from "./client";

export const ITEM_KINDS = ["event", "reminder"] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];

export const REPEAT_RULES = ["none", "weekly", "monthly", "yearly"] as const;
export type RepeatRule = (typeof REPEAT_RULES)[number];

export interface CalendarItem {
  id: number;
  kind: ItemKind;
  title: string;
  notes: string;
  /** First (or only) day, "YYYY-MM-DD". */
  startDate: string;
  /** "HH:MM", or null for an all-day item. */
  startTime: string | null;
  /** "HH:MM"; events only. */
  endTime: string | null;
  color: string;
  repeatRule: RepeatRule;
  /** Weekly repeats only: 0 = Sunday ... 6 = Saturday. Empty means "the weekday of startDate". */
  repeatWeekdays: number[];
  /** Last day a repeating item may occur; null = forever. */
  repeatUntil: string | null;
  /** Repeats every N weeks / months / years. */
  repeatInterval: number;
  /** Last day of an item that spans several days; null = it ends the day it starts. */
  endDate: string | null;
  /** The iCloud calendar it belongs to (null when not synced). */
  calendarId: number | null;
  /** Name of that calendar, for the editor. */
  calendarName: string | null;
  /** Made on another device (iPhone, Mac) rather than in Daylight. */
  fromIcloud: boolean;
  /** Repeats Daylight can only show, not edit ("2nd Tuesday"): every day it lands on. */
  occurrenceDates: string[] | null;
  /** One changed day of a repeating iCloud event. */
  parentId: number | null;
  /** Can't be edited here: a read-only calendar, a repeat Daylight can't express, or one changed day. */
  readOnly: boolean;
  createdAt: string;
}

export interface CalendarItemInput {
  kind: ItemKind;
  title: string;
  notes: string;
  startDate: string;
  startTime: string | null;
  endTime: string | null;
  color: string;
  repeatRule: RepeatRule;
  repeatWeekdays: number[];
  repeatUntil: string | null;
  repeatInterval: number;
  endDate: string | null;
  /** iCloud calendar to save it in; null when not signed in to iCloud. */
  calendarId: number | null;
}

export type OccurrenceState = "done" | "skipped";

export interface OccurrenceStateRow {
  itemId: number;
  date: string;
  state: OccurrenceState;
}

const itemRowSchema = z.object({
  id: z.number(),
  kind: z.enum(ITEM_KINDS),
  title: z.string(),
  notes: z.string(),
  start_date: z.string(),
  start_time: z.string().nullable(),
  end_time: z.string().nullable(),
  color: z.string(),
  repeat_rule: z.enum(REPEAT_RULES),
  repeat_weekdays: z.string(),
  repeat_until: z.string().nullable(),
  repeat_interval: z.number(),
  end_date: z.string().nullable(),
  calendar_id: z.number().nullable(),
  calendar_name: z.string().nullable(),
  calendar_color: z.string().nullable(),
  calendar_writable: z.number().nullable(),
  source: z.string(),
  occurrence_dates: z.string().nullable(),
  parent_id: z.number().nullable(),
  created_at: z.string(),
});

const stateRowSchema = z.object({
  item_id: z.number(),
  date: z.string(),
  state: z.enum(["done", "skipped"]),
});

function parseWeekdays(text: string): number[] {
  return text
    .split(",")
    .map((part) => Number(part))
    .filter((day) => Number.isInteger(day) && day >= 0 && day <= 6);
}

function parseDates(text: string | null): string[] | null {
  if (text === null) return null;
  try {
    const value: unknown = JSON.parse(text);
    return Array.isArray(value) ? value.filter((day): day is string => typeof day === "string") : null;
  } catch {
    return null;
  }
}

/** Everything on the calendar, except items in iCloud calendars hidden in Settings. */
export async function listCalendarItems(): Promise<CalendarItem[]> {
  const db = await getDb();
  const rows = await db.select<unknown>(
    `SELECT i.id, i.kind, i.title, i.notes, i.start_date, i.start_time, i.end_time, i.color, i.repeat_rule,
            i.repeat_weekdays, i.repeat_until, i.repeat_interval, i.end_date, i.calendar_id, i.source,
            i.occurrence_dates, i.parent_id, i.created_at,
            c.name AS calendar_name, c.color AS calendar_color, c.writable AS calendar_writable
     FROM calendar_items i
     LEFT JOIN icloud_calendars c ON c.id = i.calendar_id
     WHERE c.id IS NULL OR c.shown = 1
     ORDER BY i.start_date, COALESCE(i.start_time, '99:99'), i.id`,
  );
  return z.array(itemRowSchema).parse(rows).map((row) => {
    const occurrenceDates = parseDates(row.occurrence_dates);
    return {
      id: row.id,
      kind: row.kind,
      title: row.title,
      notes: row.notes,
      startDate: row.start_date,
      startTime: row.start_time,
      endTime: row.end_time,
      // An item in an iCloud calendar wears that calendar's colour, as it does on the iPhone.
      color: row.calendar_color ?? row.color,
      repeatRule: row.repeat_rule,
      repeatWeekdays: parseWeekdays(row.repeat_weekdays),
      repeatUntil: row.repeat_until,
      repeatInterval: Math.max(1, row.repeat_interval),
      endDate: row.end_date,
      calendarId: row.calendar_id,
      calendarName: row.calendar_name,
      fromIcloud: row.source === "icloud",
      occurrenceDates,
      parentId: row.parent_id,
      readOnly: row.parent_id !== null || occurrenceDates !== null || row.calendar_writable === 0,
      createdAt: row.created_at,
    };
  });
}

function weekdaysText(input: CalendarItemInput): string {
  if (input.repeatRule !== "weekly") return "";
  return [...new Set(input.repeatWeekdays)].sort((a, b) => a - b).join(",");
}

/** A multi-day end only makes sense after the start day. */
function endDateValue(input: CalendarItemInput): string | null {
  return input.endDate !== null && input.endDate > input.startDate ? input.endDate : null;
}

export async function createCalendarItem(input: CalendarItemInput): Promise<void> {
  const db = await getDb();
  const repeating = input.repeatRule !== "none";
  await db.execute(
    `INSERT INTO calendar_items
       (kind, title, notes, start_date, start_time, end_time, color, repeat_rule, repeat_weekdays, repeat_until,
        repeat_interval, end_date, calendar_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
    [
      input.kind,
      input.title,
      input.notes,
      input.startDate,
      input.startTime,
      input.kind === "event" ? input.endTime : null,
      input.color,
      input.repeatRule,
      weekdaysText(input),
      repeating ? input.repeatUntil : null,
      repeating ? Math.max(1, input.repeatInterval) : 1,
      endDateValue(input),
      input.calendarId,
    ],
  );
}

export async function updateCalendarItem(id: number, input: CalendarItemInput): Promise<void> {
  const db = await getDb();
  const repeating = input.repeatRule !== "none";
  await db.execute(
    `UPDATE calendar_items
        SET title = $1, notes = $2, start_date = $3, start_time = $4, end_time = $5, color = $6,
            repeat_rule = $7, repeat_weekdays = $8, repeat_until = $9, repeat_interval = $10, end_date = $11,
            calendar_id = $12
      WHERE id = $13`,
    [
      input.title,
      input.notes,
      input.startDate,
      input.startTime,
      input.kind === "event" ? input.endTime : null,
      input.color,
      input.repeatRule,
      weekdaysText(input),
      repeating ? input.repeatUntil : null,
      repeating ? Math.max(1, input.repeatInterval) : 1,
      endDateValue(input),
      input.calendarId,
      id,
    ],
  );
}

/** Moves a one-off item to another day (drag-and-drop on the calendar); a multi-day item keeps its length. */
export async function moveCalendarItem(id: number, startDate: string): Promise<void> {
  const db = await getDb();
  await db.execute(
    `UPDATE calendar_items
        SET end_date = CASE WHEN end_date IS NULL THEN NULL
                            ELSE date(end_date, (CAST(julianday($1) - julianday(start_date) AS INTEGER)) || ' days') END,
            start_date = $1
      WHERE id = $2`,
    [startDate, id],
  );
}

/** Removes the whole series; its per-day states are removed too (ON DELETE CASCADE). */
export async function deleteCalendarItem(id: number): Promise<void> {
  const db = await getDb();
  await db.execute("DELETE FROM calendar_items WHERE id = $1", [id]);
}

export async function listOccurrenceStates(): Promise<OccurrenceStateRow[]> {
  const db = await getDb();
  const rows = await db.select<unknown>("SELECT item_id, date, state FROM calendar_occurrence_states");
  return z.array(stateRowSchema).parse(rows).map((row) => ({
    itemId: row.item_id,
    date: row.date,
    state: row.state,
  }));
}

/** Sets a single day's state for an item; `null` clears it. */
export async function setOccurrenceState(
  itemId: number,
  date: string,
  state: OccurrenceState | null,
): Promise<void> {
  const db = await getDb();
  if (state === null) {
    await db.execute("DELETE FROM calendar_occurrence_states WHERE item_id = $1 AND date = $2", [
      itemId,
      date,
    ]);
    return;
  }
  await db.execute(
    `INSERT INTO calendar_occurrence_states (item_id, date, state) VALUES ($1, $2, $3)
     ON CONFLICT (item_id, date) DO UPDATE SET state = excluded.state`,
    [itemId, date, state],
  );
}
