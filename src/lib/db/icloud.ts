import { z } from "zod";
import { getDb } from "./client";
import type { RepeatRule, ItemKind } from "./calendarItems";

// ------------------------------------------------------------------------------------------------ calendars

export interface IcloudCalendar {
  id: number;
  href: string;
  name: string;
  color: string;
  writable: boolean;
  shown: boolean;
  /** "tasks": the calendar Daylight copies tasks into. */
  role: "tasks" | null;
  ctag: string | null;
  position: number;
}

const calendarRowSchema = z.object({
  id: z.number(),
  href: z.string(),
  name: z.string(),
  color: z.string(),
  writable: z.number(),
  shown: z.number(),
  role: z.enum(["tasks"]).nullable(),
  ctag: z.string().nullable(),
  position: z.number(),
});

export async function listIcloudCalendars(): Promise<IcloudCalendar[]> {
  const db = await getDb();
  const rows = await db.select<unknown>(
    "SELECT id, href, name, color, writable, shown, role, ctag, position FROM icloud_calendars ORDER BY position, name",
  );
  return z.array(calendarRowSchema).parse(rows).map((row) => ({
    ...row,
    writable: row.writable === 1,
    shown: row.shown === 1,
  }));
}

/** Adds or refreshes a calendar seen on iCloud; keeps Daylight's own choices (shown, role, ctag). */
export async function upsertIcloudCalendar(calendar: {
  href: string;
  name: string;
  color: string;
  writable: boolean;
  position: number;
}): Promise<number> {
  const db = await getDb();
  await db.execute(
    `INSERT INTO icloud_calendars (href, name, color, writable, position) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (href) DO UPDATE SET name = excluded.name, color = excluded.color, writable = excluded.writable,
                                      position = excluded.position`,
    [calendar.href, calendar.name, calendar.color, calendar.writable ? 1 : 0, calendar.position],
  );
  const rows = await db.select<{ id: number }[]>("SELECT id FROM icloud_calendars WHERE href = $1", [calendar.href]);
  return rows[0].id;
}

export async function setCalendarCtag(id: number, ctag: string | null): Promise<void> {
  const db = await getDb();
  await db.execute("UPDATE icloud_calendars SET ctag = $1 WHERE id = $2", [ctag, id]);
}

/** Showing a calendar again forgets its version, so the next sync reads it in full. */
export async function setCalendarShown(id: number, shown: boolean): Promise<void> {
  const db = await getDb();
  await db.execute("UPDATE icloud_calendars SET shown = $1, ctag = CASE WHEN $1 = 1 THEN NULL ELSE ctag END WHERE id = $2", [
    shown ? 1 : 0,
    id,
  ]);
}

export async function setTasksCalendar(id: number): Promise<void> {
  const db = await getDb();
  await db.execute("UPDATE icloud_calendars SET role = NULL WHERE role = 'tasks'");
  await db.execute("UPDATE icloud_calendars SET role = 'tasks' WHERE id = $1", [id]);
}

/**
 * A calendar that is gone from iCloud: the events that came from it go too; Daylight's own events stay
 * (and are put back into iCloud by the next sync).
 */
export async function removeIcloudCalendar(id: number): Promise<void> {
  const db = await getDb();
  await db.execute("DELETE FROM icloud_links WHERE calendar_id = $1", [id]);
  await db.execute("DELETE FROM calendar_items WHERE calendar_id = $1 AND (source = 'icloud' OR parent_id IS NOT NULL)", [id]);
  await db.execute("DELETE FROM icloud_calendars WHERE id = $1", [id]);
}

/**
 * Signing out: everything that came from iCloud is removed from Daylight, Daylight's own events and
 * tasks stay (unlinked, with the colour they had).
 */
export async function forgetIcloud(): Promise<void> {
  const db = await getDb();
  await db.execute("DELETE FROM icloud_links");
  await db.execute("DELETE FROM calendar_items WHERE source = 'icloud' OR parent_id IS NOT NULL");
  await db.execute("UPDATE calendar_items SET calendar_id = NULL WHERE calendar_id IS NOT NULL");
  await db.execute("DELETE FROM icloud_calendars");
}

// ------------------------------------------------------------------------------------------------ links

export interface IcloudLink {
  id: number;
  calendarId: number;
  href: string;
  uid: string;
  etag: string | null;
  ics: string;
  itemId: number | null;
  taskId: number | null;
  localState: string;
}

const linkRowSchema = z.object({
  id: z.number(),
  calendar_id: z.number(),
  href: z.string(),
  uid: z.string(),
  etag: z.string().nullable(),
  ics: z.string(),
  item_id: z.number().nullable(),
  task_id: z.number().nullable(),
  local_state: z.string(),
});

export async function listIcloudLinks(): Promise<IcloudLink[]> {
  const db = await getDb();
  const rows = await db.select<unknown>(
    "SELECT id, calendar_id, href, uid, etag, ics, item_id, task_id, local_state FROM icloud_links",
  );
  return z.array(linkRowSchema).parse(rows).map((row) => ({
    id: row.id,
    calendarId: row.calendar_id,
    href: row.href,
    uid: row.uid,
    etag: row.etag,
    ics: row.ics,
    itemId: row.item_id,
    taskId: row.task_id,
    localState: row.local_state,
  }));
}

export async function saveIcloudLink(link: Omit<IcloudLink, "id"> & { id?: number }): Promise<void> {
  const db = await getDb();
  const values = [link.calendarId, link.href, link.uid, link.etag, link.ics, link.itemId, link.taskId, link.localState];
  if (link.id !== undefined) {
    await db.execute(
      `UPDATE icloud_links SET calendar_id = $1, href = $2, uid = $3, etag = $4, ics = $5, item_id = $6, task_id = $7,
              local_state = $8, synced_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
        WHERE id = $9`,
      [...values, link.id],
    );
  } else {
    await db.execute(
      `INSERT INTO icloud_links (calendar_id, href, uid, etag, ics, item_id, task_id, local_state, synced_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
       ON CONFLICT (href) DO UPDATE SET calendar_id = excluded.calendar_id, uid = excluded.uid, etag = excluded.etag,
              ics = excluded.ics, item_id = excluded.item_id, task_id = excluded.task_id,
              local_state = excluded.local_state, synced_at = excluded.synced_at`,
      values,
    );
  }
}

export async function setLinkState(id: number, localState: string): Promise<void> {
  const db = await getDb();
  await db.execute("UPDATE icloud_links SET local_state = $1 WHERE id = $2", [localState, id]);
}

export async function deleteIcloudLink(id: number): Promise<void> {
  const db = await getDb();
  await db.execute("DELETE FROM icloud_links WHERE id = $1", [id]);
}

// ------------------------------------------------------------------------------------------------ items (sync side)

/** An item as the sync reads it: every row, including hidden calendars and changed days. */
export interface SyncItem {
  id: number;
  kind: ItemKind;
  title: string;
  notes: string;
  startDate: string;
  startTime: string | null;
  endTime: string | null;
  endDate: string | null;
  color: string;
  repeatRule: RepeatRule;
  repeatWeekdays: number[];
  repeatUntil: string | null;
  repeatInterval: number;
  calendarId: number | null;
  source: "daylight" | "icloud";
  locked: boolean;
  parentId: number | null;
  updatedAt: string | null;
  createdAt: string;
}

const syncItemRowSchema = z.object({
  id: z.number(),
  kind: z.enum(["event", "reminder"]),
  title: z.string(),
  notes: z.string(),
  start_date: z.string(),
  start_time: z.string().nullable(),
  end_time: z.string().nullable(),
  end_date: z.string().nullable(),
  color: z.string(),
  repeat_rule: z.enum(["none", "weekly", "monthly", "yearly"]),
  repeat_weekdays: z.string(),
  repeat_until: z.string().nullable(),
  repeat_interval: z.number(),
  calendar_id: z.number().nullable(),
  source: z.string(),
  occurrence_dates: z.string().nullable(),
  parent_id: z.number().nullable(),
  updated_at: z.string().nullable(),
  created_at: z.string(),
});

export async function listSyncItems(): Promise<SyncItem[]> {
  const db = await getDb();
  const rows = await db.select<unknown>(
    `SELECT id, kind, title, notes, start_date, start_time, end_time, end_date, color, repeat_rule, repeat_weekdays,
            repeat_until, repeat_interval, calendar_id, source, occurrence_dates, parent_id, updated_at, created_at
     FROM calendar_items`,
  );
  return z.array(syncItemRowSchema).parse(rows).map((row) => ({
    id: row.id,
    kind: row.kind,
    title: row.title,
    notes: row.notes,
    startDate: row.start_date,
    startTime: row.start_time,
    endTime: row.end_time,
    endDate: row.end_date,
    color: row.color,
    repeatRule: row.repeat_rule,
    repeatWeekdays: row.repeat_weekdays
      .split(",")
      .filter(Boolean)
      .map(Number)
      .filter((day) => Number.isInteger(day) && day >= 0 && day <= 6),
    repeatUntil: row.repeat_until,
    repeatInterval: Math.max(1, row.repeat_interval),
    calendarId: row.calendar_id,
    source: row.source === "icloud" ? "icloud" : "daylight",
    locked: row.occurrence_dates !== null,
    parentId: row.parent_id,
    updatedAt: row.updated_at,
    createdAt: row.created_at,
  }));
}

/** What an iCloud event becomes in Daylight. */
export interface RemoteFields {
  title: string;
  notes: string;
  startDate: string;
  startTime: string | null;
  endTime: string | null;
  endDate: string | null;
  repeatRule: RepeatRule;
  repeatWeekdays: number[];
  repeatUntil: string | null;
  repeatInterval: number;
  /** Repeats Daylight can't express: every day it lands on (the item is then read-only here). */
  occurrenceDates: string[] | null;
}

function remoteValues(fields: RemoteFields) {
  return [
    fields.title,
    fields.notes,
    fields.startDate,
    fields.startTime,
    fields.endTime,
    fields.endDate,
    fields.repeatRule,
    fields.repeatRule === "weekly" ? [...new Set(fields.repeatWeekdays)].sort((a, b) => a - b).join(",") : "",
    fields.repeatRule === "none" ? null : fields.repeatUntil,
    fields.repeatRule === "none" ? 1 : Math.max(1, fields.repeatInterval),
    fields.occurrenceDates === null ? null : JSON.stringify(fields.occurrenceDates),
  ];
}

export async function insertRemoteItem(
  fields: RemoteFields,
  options: { kind: ItemKind; calendarId: number; color: string; parentId: number | null },
): Promise<number> {
  const db = await getDb();
  const result = await db.execute(
    `INSERT INTO calendar_items
       (title, notes, start_date, start_time, end_time, end_date, repeat_rule, repeat_weekdays, repeat_until,
        repeat_interval, occurrence_dates, kind, calendar_id, color, parent_id, source)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, 'icloud')`,
    [...remoteValues(fields), options.kind, options.calendarId, options.color, options.parentId],
  );
  if (result.lastInsertId === undefined) throw new Error("Calendar item insert did not return an id");
  return result.lastInsertId;
}

export async function updateRemoteItem(id: number, fields: RemoteFields, calendarId: number, color: string): Promise<void> {
  const db = await getDb();
  await db.execute(
    `UPDATE calendar_items
        SET title = $1, notes = $2, start_date = $3, start_time = $4, end_time = $5, end_date = $6, repeat_rule = $7,
            repeat_weekdays = $8, repeat_until = $9, repeat_interval = $10, occurrence_dates = $11,
            calendar_id = $12, color = $13
      WHERE id = $14`,
    [...remoteValues(fields), calendarId, color, id],
  );
}

export async function setItemCalendar(id: number, calendarId: number): Promise<void> {
  const db = await getDb();
  await db.execute("UPDATE calendar_items SET calendar_id = $1 WHERE id = $2 AND calendar_id IS NOT $1", [calendarId, id]);
}

/** Keeps the stored colour in step with the calendar's, so items keep it if sync is ever turned off. */
export async function setCalendarItemColors(calendarId: number, color: string): Promise<void> {
  const db = await getDb();
  await db.execute("UPDATE calendar_items SET color = $1 WHERE calendar_id = $2 AND color <> $1", [color, calendarId]);
}

export async function deleteItemRow(id: number): Promise<void> {
  const db = await getDb();
  await db.execute("DELETE FROM calendar_items WHERE id = $1", [id]);
}

export async function deleteChildItems(parentId: number): Promise<void> {
  const db = await getDb();
  await db.execute("DELETE FROM calendar_items WHERE parent_id = $1", [parentId]);
}

/** Skipped days per item. */
export async function listSkippedDates(): Promise<Map<number, string[]>> {
  const db = await getDb();
  const rows = await db.select<{ item_id: number; date: string }[]>(
    "SELECT item_id, date FROM calendar_occurrence_states WHERE state = 'skipped' ORDER BY date",
  );
  const result = new Map<number, string[]>();
  for (const row of rows) {
    const list = result.get(row.item_id);
    if (list) list.push(row.date);
    else result.set(row.item_id, [row.date]);
  }
  return result;
}

/** Replaces an item's skipped days (ticked-off reminders stay as they are). */
export async function replaceSkippedDates(itemId: number, dates: string[]): Promise<void> {
  const db = await getDb();
  await db.execute("DELETE FROM calendar_occurrence_states WHERE item_id = $1 AND state = 'skipped'", [itemId]);
  for (const date of new Set(dates)) {
    await db.execute(
      `INSERT INTO calendar_occurrence_states (item_id, date, state) VALUES ($1, $2, 'skipped')
       ON CONFLICT (item_id, date) DO UPDATE SET state = 'skipped'`,
      [itemId, date],
    );
  }
}

// ------------------------------------------------------------------------------------------------ holidays

export interface Holiday {
  date: string;
  name: string;
  kind: "public" | "observance";
}

const holidayRowSchema = z.object({ date: z.string(), name: z.string(), kind: z.enum(["public", "observance"]) });

export async function listHolidays(): Promise<Holiday[]> {
  const db = await getDb();
  const rows = await db.select<unknown>("SELECT date, name, kind FROM holidays ORDER BY date, name");
  return z.array(holidayRowSchema).parse(rows);
}

export async function replaceHolidays(holidays: Holiday[]): Promise<void> {
  const db = await getDb();
  await db.execute("DELETE FROM holidays");
  for (const holiday of holidays) {
    await db.execute("INSERT OR IGNORE INTO holidays (date, name, kind) VALUES ($1, $2, $3)", [
      holiday.date,
      holiday.name,
      holiday.kind,
    ]);
  }
}
