/**
 * Reading and writing iCalendar (.ics) text, the format iCloud stores events in (RFC 5545).
 *
 * Only what the sync needs: components and properties as a tree (so a file can be changed in place and
 * everything Daylight doesn't know about, like alarms or invitees, is kept), text escaping, and date-time
 * values turned into Bangkok days and times.
 */

export interface IcsProperty {
  /** Upper-case, e.g. "DTSTART". */
  name: string;
  /** Upper-case parameter names, values unquoted, e.g. { TZID: "Europe/London" }. */
  params: Record<string, string>;
  /** The raw value as written (still escaped for TEXT values). */
  value: string;
  /** The whole line as it was read; written back unchanged, so properties Daylight never touches round-trip exactly. */
  raw?: string;
}

export interface IcsComponent {
  /** Upper-case, e.g. "VEVENT". */
  name: string;
  properties: IcsProperty[];
  components: IcsComponent[];
}

// ------------------------------------------------------------------------------------------------ parsing

function parseParams(text: string): { params: Record<string, string>; rest: string } {
  // `text` starts right after the property name: ";KEY=VALUE;KEY="QUOTED":value"
  const params: Record<string, string> = {};
  let index = 0;
  while (text[index] === ";") {
    index += 1;
    const equals = text.indexOf("=", index);
    if (equals < 0) break;
    const key = text.slice(index, equals).toUpperCase();
    index = equals + 1;
    let value = "";
    // A parameter can hold several comma-separated values, each optionally quoted.
    for (;;) {
      if (text[index] === '"') {
        const close = text.indexOf('"', index + 1);
        const end = close < 0 ? text.length : close;
        value += text.slice(index + 1, end);
        index = end + 1;
      } else {
        let end = index;
        while (end < text.length && text[end] !== ";" && text[end] !== ":" && text[end] !== ",") end += 1;
        value += text.slice(index, end);
        index = end;
      }
      if (text[index] === ",") {
        value += ",";
        index += 1;
        continue;
      }
      break;
    }
    params[key] = value;
  }
  const rest = text[index] === ":" ? text.slice(index + 1) : text.slice(index);
  return { params, rest };
}

function parseLine(line: string): IcsProperty | null {
  const match = /^[A-Za-z0-9-]+/.exec(line);
  if (!match) return null;
  const name = match[0].toUpperCase();
  const { params, rest } = parseParams(line.slice(name.length));
  return { name, params, value: rest, raw: line };
}

/** Parses .ics text. Returns the first top-level component (normally VCALENDAR). */
export function parseIcs(text: string): IcsComponent | null {
  // Unfold: a line break followed by a space or tab continues the previous line.
  const lines = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").replace(/\n[ \t]/g, "").split("\n");
  const root: IcsComponent = { name: "", properties: [], components: [] };
  const stack: IcsComponent[] = [root];
  for (const raw of lines) {
    if (raw.trim() === "") continue;
    const property = parseLine(raw);
    if (!property) continue;
    const top = stack[stack.length - 1];
    if (property.name === "BEGIN") {
      const component: IcsComponent = { name: property.value.trim().toUpperCase(), properties: [], components: [] };
      top.components.push(component);
      stack.push(component);
    } else if (property.name === "END") {
      if (stack.length > 1) stack.pop();
    } else {
      top.properties.push(property);
    }
  }
  return root.components[0] ?? null;
}

// ------------------------------------------------------------------------------------------------ writing

function utf8Length(char: string): number {
  const code = char.codePointAt(0) ?? 0;
  if (code < 0x80) return 1;
  if (code < 0x800) return 2;
  if (code < 0x10000) return 3;
  return 4;
}

/** Folds one content line at 75 octets, never inside a character (RFC 5545 3.1). */
function foldLine(line: string): string {
  const parts: string[] = [];
  let current = "";
  let length = 0;
  for (const char of line) {
    const size = utf8Length(char);
    const limit = parts.length === 0 ? 75 : 74;
    if (length + size > limit) {
      parts.push(current);
      current = "";
      length = 0;
    }
    current += char;
    length += size;
  }
  parts.push(current);
  return parts.join("\r\n ");
}

function needsQuotes(value: string): boolean {
  return /[;:,]/.test(value);
}

function serializeProperty(property: IcsProperty): string {
  if (property.raw !== undefined) return foldLine(property.raw);
  let line = property.name;
  for (const [key, value] of Object.entries(property.params)) {
    line += `;${key}=${needsQuotes(value) && !value.includes(",") ? `"${value}"` : value}`;
  }
  return foldLine(`${line}:${property.value}`);
}

export function serializeIcs(component: IcsComponent): string {
  const lines: string[] = [];
  const walk = (node: IcsComponent) => {
    lines.push(`BEGIN:${node.name}`);
    for (const property of node.properties) lines.push(serializeProperty(property));
    for (const child of node.components) walk(child);
    lines.push(`END:${node.name}`);
  };
  walk(component);
  return `${lines.join("\r\n")}\r\n`;
}

// ------------------------------------------------------------------------------------------------ helpers

export function prop(component: IcsComponent, name: string): IcsProperty | undefined {
  return component.properties.find((property) => property.name === name);
}

export function props(component: IcsComponent, name: string): IcsProperty[] {
  return component.properties.filter((property) => property.name === name);
}

export function unescapeText(value: string): string {
  return value.replace(/\\([\\;,nN])/g, (_match, char: string) => (char === "n" || char === "N" ? "\n" : char));
}

export function escapeText(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
}

export function textProp(component: IcsComponent, name: string): string {
  const property = prop(component, name);
  return property ? unescapeText(property.value) : "";
}

// ------------------------------------------------------------------------------------------------ time

const BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1000;
export const BANGKOK_TZID = "Asia/Bangkok";

/** How far `timeZone` is ahead of UTC at the instant `utcMs`, in ms; null for a zone the system doesn't know. */
function zoneOffsetMs(utcMs: number, timeZone: string): number | null {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }).formatToParts(new Date(utcMs));
    const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
    const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour") % 24, get("minute"), get("second"));
    return asUtc - utcMs;
  } catch {
    return null;
  }
}

/** A wall-clock time in `timeZone` (given as if it were UTC) to the real UTC instant. */
function wallToUtc(wallMs: number, timeZone: string): number {
  const first = zoneOffsetMs(wallMs, timeZone);
  if (first === null) return wallMs - BANGKOK_OFFSET_MS;
  const second = zoneOffsetMs(wallMs - first, timeZone) ?? first;
  return wallMs - second;
}

export interface IcsTime {
  /** All-day value (VALUE=DATE). */
  allDay: boolean;
  /** The day in Bangkok, "YYYY-MM-DD". */
  date: string;
  /** "HH:MM" in Bangkok; null for all-day values. */
  time: string | null;
  /** The instant (ms since 1970); all-day values count from Bangkok midnight. */
  ms: number;
}

const pad = (value: number, size = 2) => String(value).padStart(size, "0");

/** A UTC instant to Bangkok's day and time. */
export function bangkokParts(ms: number): { date: string; time: string } {
  const local = new Date(ms + BANGKOK_OFFSET_MS);
  return {
    date: `${local.getUTCFullYear()}-${pad(local.getUTCMonth() + 1)}-${pad(local.getUTCDate())}`,
    time: `${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}`,
  };
}

/** Bangkok day + "HH:MM" to the UTC instant. */
export function bangkokMs(date: string, time: string | null): number {
  const [year, month, day] = date.split("-").map(Number);
  const [hours, minutes] = (time ?? "00:00").split(":").map(Number);
  return Date.UTC(year, month - 1, day, hours, minutes) - BANGKOK_OFFSET_MS;
}

/** One date or date-time value ("20261127", "20261127T090000Z", or with a TZID). */
export function parseTimeValue(value: string, params: Record<string, string>): IcsTime | null {
  const match = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(value.trim());
  if (!match) return null;
  const [, y, mo, d, h, mi, s, z] = match;
  if (h === undefined || params.VALUE === "DATE") {
    const date = `${y}-${mo}-${d}`;
    return { allDay: true, date, time: null, ms: bangkokMs(date, null) };
  }
  const wall = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s ?? 0));
  let ms: number;
  if (z) ms = wall;
  else if (params.TZID) ms = wallToUtc(wall, params.TZID.replace(/^\//, ""));
  // A "floating" time means local time, which for Daylight is Bangkok.
  else ms = wall - BANGKOK_OFFSET_MS;
  const parts = bangkokParts(ms);
  return { allDay: false, date: parts.date, time: parts.time, ms };
}

export function parseTimeProp(property: IcsProperty | undefined): IcsTime | null {
  return property ? parseTimeValue(property.value, property.params) : null;
}

/** "YYYY-MM-DD" -> "YYYYMMDD". */
export function icsDate(date: string): string {
  return date.replace(/-/g, "");
}

/** Bangkok day + "HH:MM" -> "YYYYMMDDTHHMM00" (wall time, used with TZID=Asia/Bangkok). */
export function icsLocalDateTime(date: string, time: string): string {
  return `${icsDate(date)}T${time.replace(":", "")}00`;
}

/** An instant -> "YYYYMMDDTHHMMSSZ". */
export function icsUtc(ms: number): string {
  const value = new Date(ms);
  return (
    `${value.getUTCFullYear()}${pad(value.getUTCMonth() + 1)}${pad(value.getUTCDate())}` +
    `T${pad(value.getUTCHours())}${pad(value.getUTCMinutes())}${pad(value.getUTCSeconds())}Z`
  );
}

/** "P1D", "PT1H30M", "-PT15M", "P2W" -> ms. */
export function parseDuration(value: string): number | null {
  const match = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(value.trim());
  if (!match) return null;
  const [, sign, weeks, days, hours, minutes, seconds] = match;
  const total =
    (Number(weeks ?? 0) * 7 + Number(days ?? 0)) * 86_400_000 +
    Number(hours ?? 0) * 3_600_000 +
    Number(minutes ?? 0) * 60_000 +
    Number(seconds ?? 0) * 1000;
  return sign === "-" ? -total : total;
}

/** The VTIMEZONE block for Bangkok (UTC+7 all year, no daylight saving). */
export function bangkokTimezone(): IcsComponent {
  return {
    name: "VTIMEZONE",
    properties: [{ name: "TZID", params: {}, value: BANGKOK_TZID }],
    components: [
      {
        name: "STANDARD",
        properties: [
          { name: "DTSTART", params: {}, value: "19700101T000000" },
          { name: "TZOFFSETFROM", params: {}, value: "+0700" },
          { name: "TZOFFSETTO", params: {}, value: "+0700" },
          { name: "TZNAME", params: {}, value: "+07" },
        ],
        components: [],
      },
    ],
  };
}
