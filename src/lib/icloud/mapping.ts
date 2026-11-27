/**
 * iCloud event files <-> Daylight items and tasks.
 *
 * Reading keeps everything Daylight's calendar can show; repeats it can't express are expanded into a
 * list of days and kept read-only. Writing changes only the parts Daylight owns (title, notes, times,
 * repeat, skipped days) inside the file as it was, so alarms, places and invitees set on the iPhone stay.
 */

import { addDays, format, parseISO } from "date-fns";
import {
  bangkokMs,
  bangkokParts,
  bangkokTimezone,
  BANGKOK_TZID,
  escapeText,
  icsDate,
  icsLocalDateTime,
  icsUtc,
  parseDuration,
  parseIcs,
  parseTimeProp,
  parseTimeValue,
  prop,
  props,
  serializeIcs,
  textProp,
  type IcsComponent,
  type IcsProperty,
} from "@/lib/ical";
import { expandRRule, parseRRule, WEEKDAY_CODES, type RRule } from "@/lib/rrule";
import type { ItemKind } from "@/lib/db/calendarItems";
import type { RemoteFields, SyncItem } from "@/lib/db/icloud";
import type { Task } from "@/lib/db/tasks";

const PRODID = "-//Daylight//Daylight 2//EN";
/**
 * Timed things without an end (tasks, reminders, events with only a start time) get this long on iCloud,
 * marked so reading back drops it again. iCloud refuses a timed event with no end (it answers 404).
 */
const NO_END_MINUTES = 30;
const NO_END_FLAG = "X-DAYLIGHT-NO-END";
const KIND_FLAG = "X-DAYLIGHT-KIND";
/** Read-only repeats are listed this far ahead. */
const EXPAND_YEARS = 5;

function shiftDate(date: string, days: number): string {
  return format(addDays(parseISO(date), days), "yyyy-MM-dd");
}

/** "UNTIL" values (date or date-time) to a Bangkok day. */
function untilToDate(value: string): string | null {
  return parseTimeValue(value, {})?.date ?? null;
}

// ------------------------------------------------------------------------------------------------ reading

export interface RemoteOverride {
  fields: RemoteFields;
}

export interface RemoteEvent {
  uid: string;
  fields: RemoteFields;
  kind: ItemKind;
  /** EXDATE days, plus the original days of changed ones (those are shown as their own items). */
  skipped: string[];
  /** Days of a repeating event that were changed on another device. */
  overrides: RemoteOverride[];
  /** LAST-MODIFIED (or DTSTAMP), ms. */
  modifiedMs: number | null;
  /** A task Daylight wrote (never read back as an event). */
  isDaylightTask: boolean;
}

function eventTimes(event: IcsComponent): Pick<RemoteFields, "startDate" | "startTime" | "endDate" | "endTime"> | null {
  const start = parseTimeProp(prop(event, "DTSTART"));
  if (!start) return null;
  const endProp = parseTimeProp(prop(event, "DTEND"));
  const durationValue = prop(event, "DURATION")?.value;
  const duration = durationValue ? parseDuration(durationValue) : null;

  if (start.allDay) {
    // DTEND is the day after the last day.
    let lastDay = start.date;
    if (endProp) lastDay = shiftDate(endProp.date, -1);
    else if (duration !== null) lastDay = shiftDate(start.date, Math.max(1, Math.round(duration / 86_400_000)) - 1);
    return { startDate: start.date, startTime: null, endDate: lastDay > start.date ? lastDay : null, endTime: null };
  }

  let endMs: number | null = endProp ? endProp.ms : duration !== null ? start.ms + duration : null;
  if (prop(event, NO_END_FLAG) && endMs === start.ms + NO_END_MINUTES * 60_000) endMs = null;
  if (endMs === null || endMs <= start.ms) {
    return { startDate: start.date, startTime: start.time, endDate: null, endTime: null };
  }
  const end = bangkokParts(endMs);
  if (end.date === start.date) {
    return { startDate: start.date, startTime: start.time, endDate: null, endTime: end.time };
  }
  // Ending at midnight belongs to the day it started.
  if (end.time === "00:00" && end.date === shiftDate(start.date, 1)) {
    return { startDate: start.date, startTime: start.time, endDate: null, endTime: "23:59" };
  }
  return { startDate: start.date, startTime: start.time, endDate: end.date, endTime: end.time };
}

/** Can Daylight's own repeat options express this rule? If so, how. */
function toDaylightRepeat(
  rule: RRule,
  startDate: string,
): Pick<RemoteFields, "repeatRule" | "repeatWeekdays" | "repeatInterval"> | null {
  if (rule.unsupported.length > 0 || rule.bySetPos.length > 0) return null;
  const start = parseISO(startDate);
  const plainDays = rule.byDay.every((day) => day.nth === 0);
  switch (rule.freq) {
    case "DAILY":
      if (rule.interval !== 1 || rule.byMonth.length > 0 || rule.byMonthDay.length > 0 || !plainDays) return null;
      return {
        repeatRule: "weekly",
        repeatWeekdays: rule.byDay.length > 0 ? rule.byDay.map((day) => day.weekday) : [0, 1, 2, 3, 4, 5, 6],
        repeatInterval: 1,
      };
    case "WEEKLY": {
      if (rule.byMonth.length > 0 || rule.byMonthDay.length > 0 || !plainDays) return null;
      const weekdays = rule.byDay.map((day) => day.weekday);
      // Daylight counts weeks from Sunday; "every 2 weeks on Sun + Mon" with Monday weeks would shift.
      if (rule.interval > 1 && weekdays.length > 1 && weekdays.includes(0) && rule.wkst !== 0) return null;
      return { repeatRule: "weekly", repeatWeekdays: weekdays, repeatInterval: rule.interval };
    }
    case "MONTHLY":
      if (rule.byDay.length > 0 || rule.byMonth.length > 0) return null;
      if (rule.byMonthDay.length > 1 || (rule.byMonthDay.length === 1 && rule.byMonthDay[0] !== start.getDate())) return null;
      return { repeatRule: "monthly", repeatWeekdays: [], repeatInterval: rule.interval };
    case "YEARLY":
      if (rule.byDay.length > 0) return null;
      if (rule.byMonth.length > 1 || (rule.byMonth.length === 1 && rule.byMonth[0] !== start.getMonth() + 1)) return null;
      if (rule.byMonthDay.length > 1 || (rule.byMonthDay.length === 1 && rule.byMonthDay[0] !== start.getDate())) return null;
      return { repeatRule: "yearly", repeatWeekdays: [], repeatInterval: rule.interval };
  }
}

function fieldsOf(event: IcsComponent, horizon: string): RemoteFields | null {
  const times = eventTimes(event);
  if (!times) return null;
  const base: RemoteFields = {
    title: textProp(event, "SUMMARY").trim() || "(No title)",
    notes: textProp(event, "DESCRIPTION").trim(),
    ...times,
    repeatRule: "none",
    repeatWeekdays: [],
    repeatUntil: null,
    repeatInterval: 1,
    occurrenceDates: null,
  };
  const rules = props(event, "RRULE");
  const extraDates = props(event, "RDATE");
  if (rules.length === 0 && extraDates.length === 0) return base;

  const rule = rules.length === 1 ? parseRRule(rules[0].value, untilToDate) : null;
  const daylight = rule && extraDates.length === 0 ? toDaylightRepeat(rule, times.startDate) : null;
  if (rule && daylight) {
    let until = rule.until;
    if (rule.count !== null) {
      const days = expandRRule(rule, times.startDate, { horizon: shiftDate(times.startDate, 366 * 30) });
      until = days[days.length - 1] ?? times.startDate;
    }
    return { ...base, ...daylight, repeatUntil: until };
  }

  // Shown day by day, edited on the iPhone.
  const days = new Set<string>(rule ? expandRRule(rule, times.startDate, { horizon }) : [times.startDate]);
  for (const property of extraDates) {
    for (const value of property.value.split(",")) {
      const parsed = parseTimeValue(value, property.params);
      if (parsed && parsed.date <= horizon) days.add(parsed.date);
    }
  }
  return { ...base, occurrenceDates: [...days].sort() };
}

function dateList(properties: IcsProperty[]): string[] {
  const days: string[] = [];
  for (const property of properties) {
    for (const value of property.value.split(",")) {
      const parsed = parseTimeValue(value, property.params);
      if (parsed) days.push(parsed.date);
    }
  }
  return days;
}

export function readEvent(ics: string, today: string): RemoteEvent | null {
  const calendar = parseIcs(ics);
  if (!calendar) return null;
  const events = calendar.components.filter((component) => component.name === "VEVENT");
  const master = events.find((event) => !prop(event, "RECURRENCE-ID")) ?? events[0];
  if (!master) return null;
  const horizon = shiftDate(today, 366 * EXPAND_YEARS);
  const fields = fieldsOf(master, horizon);
  if (!fields) return null;

  const skipped = dateList(props(master, "EXDATE"));
  const overrides: RemoteOverride[] = [];
  if (master !== events[0] || events.length > 1) {
    for (const event of events) {
      if (event === master || !prop(event, "RECURRENCE-ID")) continue;
      const original = parseTimeProp(prop(event, "RECURRENCE-ID"));
      if (original) skipped.push(original.date);
      if (prop(event, "STATUS")?.value.toUpperCase() === "CANCELLED") continue;
      const changed = fieldsOf({ ...event, properties: event.properties.filter((p) => p.name !== "RRULE" && p.name !== "RDATE") }, horizon);
      if (changed) overrides.push({ fields: changed });
    }
  }

  const modified = parseTimeProp(prop(master, "LAST-MODIFIED")) ?? parseTimeProp(prop(master, "DTSTAMP"));
  const kindValue = prop(master, KIND_FLAG)?.value.trim().toLowerCase();
  return {
    uid: prop(master, "UID")?.value.trim() ?? "",
    fields,
    kind: kindValue === "reminder" ? "reminder" : "event",
    skipped: [...new Set(skipped)].sort(),
    overrides,
    modifiedMs: modified?.ms ?? null,
    isDaylightTask: prop(master, "X-DAYLIGHT-TASK") !== undefined,
  };
}

// ------------------------------------------------------------------------------------------------ writing

function property(name: string, value: string, params: Record<string, string> = {}): IcsProperty {
  return { name, params, value };
}

function timeProps(
  startDate: string,
  startTime: string | null,
  endDate: string | null,
  endTime: string | null,
): IcsProperty[] {
  if (startTime === null) {
    const lastDay = endDate !== null && endDate > startDate ? endDate : startDate;
    return [
      property("DTSTART", icsDate(startDate), { VALUE: "DATE" }),
      property("DTEND", icsDate(shiftDate(lastDay, 1)), { VALUE: "DATE" }),
    ];
  }
  const tz = { TZID: BANGKOK_TZID };
  const start = property("DTSTART", icsLocalDateTime(startDate, startTime), tz);
  if (endTime !== null) {
    let endDay = endDate !== null && endDate > startDate ? endDate : startDate;
    if (endTime === "23:59" && endDay === startDate) return [start, property("DTEND", icsLocalDateTime(shiftDate(startDate, 1), "00:00"), tz)];
    if (endDay === startDate && endTime <= startTime) endDay = shiftDate(startDate, 1);
    return [start, property("DTEND", icsLocalDateTime(endDay, endTime), tz)];
  }
  const end = bangkokParts(bangkokMs(startDate, startTime) + NO_END_MINUTES * 60_000);
  return [start, property("DTEND", icsLocalDateTime(end.date, end.time), tz), property(NO_END_FLAG, "1")];
}

function rruleValue(item: SyncItem): string | null {
  if (item.repeatRule === "none") return null;
  const parts = [`FREQ=${item.repeatRule.toUpperCase()}`];
  if (item.repeatInterval > 1) parts.push(`INTERVAL=${item.repeatInterval}`);
  if (item.repeatRule === "weekly") {
    const days = item.repeatWeekdays.length > 0 ? item.repeatWeekdays : [parseISO(item.startDate).getDay()];
    parts.push(`BYDAY=${[...new Set(days)].sort((a, b) => a - b).map((day) => WEEKDAY_CODES[day]).join(",")}`);
    if (item.repeatInterval > 1) parts.push("WKST=SU");
  }
  if (item.repeatUntil !== null) {
    parts.push(
      item.startTime === null
        ? `UNTIL=${icsDate(item.repeatUntil)}`
        : `UNTIL=${icsUtc(bangkokMs(item.repeatUntil, item.startTime))}`,
    );
  }
  return parts.join(";");
}

function exdateProp(item: SyncItem, days: string[]): IcsProperty | null {
  if (item.repeatRule === "none" || days.length === 0) return null;
  if (item.startTime === null) return property("EXDATE", days.map(icsDate).join(","), { VALUE: "DATE" });
  return property("EXDATE", days.map((day) => icsLocalDateTime(day, item.startTime!)).join(","), { TZID: BANGKOK_TZID });
}

/** Properties Daylight writes itself; everything else in a VEVENT is left as it was. */
const OWNED = new Set([
  "SUMMARY",
  "DESCRIPTION",
  "DTSTART",
  "DTEND",
  "DURATION",
  "RRULE",
  "EXDATE",
  "DTSTAMP",
  "LAST-MODIFIED",
  "SEQUENCE",
  NO_END_FLAG,
  KIND_FLAG,
]);

function ensureBangkokTimezone(calendar: IcsComponent) {
  const has = calendar.components.some(
    (component) => component.name === "VTIMEZONE" && prop(component, "TZID")?.value === BANGKOK_TZID,
  );
  if (!has) calendar.components.unshift(bangkokTimezone());
}

function newCalendar(): IcsComponent {
  return {
    name: "VCALENDAR",
    properties: [property("VERSION", "2.0"), property("PRODID", PRODID), property("CALSCALE", "GREGORIAN")],
    components: [],
  };
}

/**
 * The event file for a Daylight item: the previous file (if any) with Daylight's parts replaced.
 * Changed single days from the iPhone are kept unless the repeat itself moved.
 */
export function writeItem(item: SyncItem, skipped: string[], uid: string, previousIcs: string | null): string {
  const now = icsUtc(Date.now());
  const calendar = (previousIcs ? parseIcs(previousIcs) : null) ?? newCalendar();
  let master = calendar.components.find((component) => component.name === "VEVENT" && !prop(component, "RECURRENCE-ID"));
  const owned: IcsProperty[] = [
    property("DTSTAMP", now),
    property("LAST-MODIFIED", now),
    property("SUMMARY", escapeText(item.title)),
    ...timeProps(item.startDate, item.startTime, item.endDate, item.endTime),
  ];
  if (item.notes) owned.push(property("DESCRIPTION", escapeText(item.notes)));
  const rule = rruleValue(item);
  if (rule) owned.push(property("RRULE", rule));
  if (item.kind === "reminder") owned.push(property(KIND_FLAG, "reminder"));

  // Changed days only make sense while the series they belong to stays where it was.
  const oldStart = master ? prop(master, "DTSTART")?.value : undefined;
  const oldRule = master ? prop(master, "RRULE")?.value : undefined;
  const newStart = owned.find((p) => p.name === "DTSTART")?.value;
  const keepOverrides = oldStart === newStart && (oldRule ?? null) === rule;
  const overrideDays = new Set<string>();
  if (keepOverrides) {
    for (const component of calendar.components) {
      if (component.name !== "VEVENT" || !prop(component, "RECURRENCE-ID")) continue;
      const original = parseTimeProp(prop(component, "RECURRENCE-ID"));
      if (original) overrideDays.add(original.date);
    }
  } else {
    calendar.components = calendar.components.filter((c) => c.name !== "VEVENT" || !prop(c, "RECURRENCE-ID"));
  }
  const exdate = exdateProp(item, skipped.filter((day) => !overrideDays.has(day)));
  if (exdate) owned.push(exdate);

  if (master) {
    const sequence = Number(prop(master, "SEQUENCE")?.value ?? 0) || 0;
    master.properties = [
      ...master.properties.filter((p) => !OWNED.has(p.name)),
      ...owned,
      property("SEQUENCE", String(sequence + 1)),
    ];
  } else {
    master = {
      name: "VEVENT",
      properties: [property("UID", uid), ...owned, property("SEQUENCE", "0")],
      components: [],
    };
    calendar.components.push(master);
  }
  ensureBangkokTimezone(calendar);
  return serializeIcs(calendar);
}

/** The event file for a task: "✓ " in front once it's done; it doesn't block time on the iPhone. */
export function writeTask(task: Task, uid: string): string {
  const now = icsUtc(Date.now());
  const calendar = newCalendar();
  const event: IcsComponent = {
    name: "VEVENT",
    properties: [
      property("UID", uid),
      property("DTSTAMP", now),
      property("LAST-MODIFIED", now),
      property("SUMMARY", escapeText(`${task.status === "done" ? "✓ " : ""}${task.title}`)),
      ...timeProps(task.dueDate!, task.dueTime, null, null),
      property("TRANSP", "TRANSPARENT"),
      property("X-DAYLIGHT-TASK", "1"),
    ],
    components: [],
  };
  if (task.notes) event.properties.push(property("DESCRIPTION", escapeText(task.notes)));
  calendar.components.push(event);
  ensureBangkokTimezone(calendar);
  return serializeIcs(calendar);
}

/** A task as its event in Apple Calendar says it is. */
export interface RemoteTask {
  uid: string;
  title: string;
  notes: string;
  /** "✓ " in front of the title. */
  done: boolean;
  dueDate: string;
  dueTime: string | null;
  modifiedMs: number | null;
}

const DONE_MARK = /^\s*[✓✔☑]\s*/;

/** Reads a task's event; typing "✓ " in front of its title on the iPhone ticks it off. */
export function readTask(ics: string, today: string): RemoteTask | null {
  const event = readEvent(ics, today);
  if (!event) return null;
  const raw = event.fields.title === "(No title)" ? "" : event.fields.title;
  const done = DONE_MARK.test(raw);
  return {
    uid: event.uid,
    title: raw.replace(DONE_MARK, "").trim() || "Untitled task",
    notes: event.fields.notes,
    done,
    dueDate: event.fields.startDate,
    dueTime: event.fields.startTime,
    modifiedMs: event.modifiedMs,
  };
}

/** What of an item the sync compares to notice a change made in Daylight. */
export function itemState(item: SyncItem, skipped: string[]): string {
  return JSON.stringify([
    item.kind,
    item.title,
    item.notes,
    item.startDate,
    item.startTime,
    item.endDate,
    item.endTime,
    item.repeatRule,
    item.repeatWeekdays,
    item.repeatUntil,
    item.repeatInterval,
    item.calendarId,
    item.repeatRule === "none" ? [] : skipped,
  ]);
}

export function taskState(task: Task): string {
  return JSON.stringify([task.title, task.notes, task.status === "done", task.dueDate, task.dueTime]);
}
