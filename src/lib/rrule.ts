/**
 * Repeat rules from iCalendar (RRULE, RFC 5545): parsing them, and listing the days they land on.
 *
 * Works on whole days (Bangkok), which is all Daylight's calendar shows. Used to turn "5 times" into an
 * end date, and to show repeats Daylight's own model can't express ("2nd Tuesday of the month").
 */

export type Freq = "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";

export const WEEKDAY_CODES = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"] as const;

export interface ByDay {
  /** 0 = Sunday ... 6 = Saturday. */
  weekday: number;
  /** 2 = "2nd", -1 = "last"; 0 = every such weekday. */
  nth: number;
}

export interface RRule {
  freq: Freq;
  interval: number;
  count: number | null;
  /** Last allowed day, "YYYY-MM-DD" (Bangkok). */
  until: string | null;
  byDay: ByDay[];
  byMonthDay: number[];
  /** 1..12 */
  byMonth: number[];
  bySetPos: number[];
  /** Week start, 0 = Sunday ... 6 = Saturday (RFC default: Monday). */
  wkst: number;
  /** Parts this expander doesn't handle (BYHOUR, BYWEEKNO, ...): the rule can't be trusted day by day. */
  unsupported: string[];
}

const ALLOWED = new Set(["FREQ", "INTERVAL", "COUNT", "UNTIL", "BYDAY", "BYMONTHDAY", "BYMONTH", "BYSETPOS", "WKST"]);

function numbers(text: string): number[] {
  return text
    .split(",")
    .map((part) => Number(part))
    .filter((value) => Number.isInteger(value) && value !== 0);
}

/**
 * Parses "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE". `untilToDate` turns the UNTIL value (date or date-time)
 * into a Bangkok day.
 */
export function parseRRule(text: string, untilToDate: (value: string) => string | null): RRule | null {
  const parts = new Map<string, string>();
  for (const piece of text.trim().split(";")) {
    const [key, value] = piece.split("=");
    if (key && value !== undefined) parts.set(key.toUpperCase(), value.trim());
  }
  const freq = parts.get("FREQ")?.toUpperCase();
  if (freq !== "DAILY" && freq !== "WEEKLY" && freq !== "MONTHLY" && freq !== "YEARLY") return null;
  const byDay: ByDay[] = [];
  for (const code of (parts.get("BYDAY") ?? "").split(",").filter(Boolean)) {
    const match = /^([+-]?\d{1,2})?(SU|MO|TU|WE|TH|FR|SA)$/i.exec(code.trim());
    if (!match) return null;
    byDay.push({ nth: match[1] ? Number(match[1]) : 0, weekday: WEEKDAY_CODES.indexOf(match[2].toUpperCase() as never) });
  }
  const wkst = WEEKDAY_CODES.indexOf((parts.get("WKST") ?? "MO").toUpperCase() as never);
  const untilRaw = parts.get("UNTIL");
  return {
    freq,
    interval: Math.max(1, Number(parts.get("INTERVAL") ?? 1) || 1),
    count: parts.has("COUNT") ? Math.max(0, Number(parts.get("COUNT")) || 0) : null,
    until: untilRaw ? untilToDate(untilRaw) : null,
    byDay,
    byMonthDay: numbers(parts.get("BYMONTHDAY") ?? ""),
    byMonth: numbers(parts.get("BYMONTH") ?? "").filter((month) => month >= 1 && month <= 12),
    bySetPos: numbers(parts.get("BYSETPOS") ?? ""),
    wkst: wkst < 0 ? 1 : wkst,
    unsupported: [...parts.keys()].filter((key) => !ALLOWED.has(key)),
  };
}

// ------------------------------------------------------------------------------------------------ day maths

/** "YYYY-MM-DD" -> days since 1970-01-01. */
export function dayNumber(date: string): number {
  const [year, month, day] = date.split("-").map(Number);
  return Math.round(Date.UTC(year, month - 1, day) / 86_400_000);
}

export function fromDayNumber(value: number): string {
  const date = new Date(value * 86_400_000);
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
}

/** 0 = Sunday ... 6 = Saturday (1970-01-01 was a Thursday). */
export function weekdayOfDay(value: number): number {
  return (((value + 4) % 7) + 7) % 7;
}

function ymd(value: number): { year: number; month: number; day: number } {
  const date = new Date(value * 86_400_000);
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function daysInYear(year: number): number {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 366 : 365;
}

// ------------------------------------------------------------------------------------------------ expansion

interface DayInfo {
  value: number;
  year: number;
  month: number;
  day: number;
  weekday: number;
}

function info(value: number): DayInfo {
  return { value, ...ymd(value), weekday: weekdayOfDay(value) };
}

/** Does `day` pass the rule's BY* filters (with defaults taken from the first day, as RFC 5545 says)? */
function matches(rule: RRule, day: DayInfo, start: DayInfo): boolean {
  if (rule.byMonth.length > 0 && !rule.byMonth.includes(day.month)) return false;

  if (rule.byMonthDay.length > 0) {
    const length = daysInMonth(day.year, day.month);
    const ok = rule.byMonthDay.some((wanted) => (wanted > 0 ? wanted === day.day : length + wanted + 1 === day.day));
    if (!ok) return false;
  }

  if (rule.byDay.length > 0) {
    const ok = rule.byDay.some(({ weekday, nth }) => {
      if (weekday !== day.weekday) return false;
      if (nth === 0) return true;
      // Count within the month, or within the year for a yearly rule without BYMONTH.
      if (rule.freq === "YEARLY" && rule.byMonth.length === 0) {
        const dayOfYear = day.value - dayNumber(`${day.year}-01-01`) + 1;
        const fromStart = Math.floor((dayOfYear - 1) / 7) + 1;
        const fromEnd = -(Math.floor((daysInYear(day.year) - dayOfYear) / 7) + 1);
        return nth === fromStart || nth === fromEnd;
      }
      const fromStart = Math.floor((day.day - 1) / 7) + 1;
      const fromEnd = -(Math.floor((daysInMonth(day.year, day.month) - day.day) / 7) + 1);
      return nth === fromStart || nth === fromEnd;
    });
    if (!ok) return false;
  }

  // Defaults: whatever the rule leaves open comes from the first occurrence.
  const noDayRule = rule.byDay.length === 0 && rule.byMonthDay.length === 0;
  switch (rule.freq) {
    case "WEEKLY":
      return rule.byDay.length > 0 || day.weekday === start.weekday;
    case "MONTHLY":
      return !noDayRule || day.day === start.day;
    case "YEARLY":
      if (!noDayRule) return true;
      return day.day === start.day && (rule.byMonth.length > 0 || day.month === start.month);
    default:
      return true;
  }
}

/** Which repeat period a day falls in, counted from the first day's (for INTERVAL and BYSETPOS). */
function periodIndex(rule: RRule, day: DayInfo, start: DayInfo): number {
  switch (rule.freq) {
    case "DAILY":
      return day.value - start.value;
    case "WEEKLY": {
      const weekStart = (value: number) => value - ((weekdayOfDay(value) - rule.wkst + 7) % 7);
      return Math.round((weekStart(day.value) - weekStart(start.value)) / 7);
    }
    case "MONTHLY":
      return (day.year - start.year) * 12 + (day.month - start.month);
    case "YEARLY":
      return day.year - start.year;
  }
}

export interface ExpandOptions {
  /** Stop listing after this day, "YYYY-MM-DD". */
  horizon: string;
  /** At most this many days. */
  limit?: number;
}

/**
 * The days a rule lands on, from `startDate` (always the first) up to its UNTIL / COUNT or the horizon.
 */
export function expandRRule(rule: RRule, startDate: string, options: ExpandOptions): string[] {
  const start = info(dayNumber(startDate));
  const last = Math.min(dayNumber(options.horizon), rule.until ? dayNumber(rule.until) : Infinity);
  const limit = Math.min(options.limit ?? 5000, rule.count ?? Infinity);
  const result: string[] = [fromDayNumber(start.value)];
  if (limit <= 1) return result;

  let pending: DayInfo[] = [];
  let pendingPeriod: number | null = null;
  const flush = () => {
    if (pending.length === 0) return;
    let chosen = pending;
    if (rule.bySetPos.length > 0) {
      chosen = rule.bySetPos
        .map((position) => (position > 0 ? pending[position - 1] : pending[pending.length + position]))
        .filter((day): day is DayInfo => day !== undefined)
        .sort((a, b) => a.value - b.value);
    }
    for (const day of chosen) {
      if (day.value <= start.value) continue;
      if (result.length >= limit) return;
      result.push(fromDayNumber(day.value));
    }
    pending = [];
  };

  // BYSETPOS picks within a whole period, so start counting from the beginning of the first one.
  let value = start.value - (rule.bySetPos.length > 0 ? 366 : 0);
  for (; value <= last && result.length < limit; value += 1) {
    const day = info(value);
    const period = periodIndex(rule, day, start);
    if (period < 0) continue;
    if (period !== pendingPeriod) {
      flush();
      pendingPeriod = period;
    }
    if (period % rule.interval !== 0) continue;
    if (matches(rule, day, start)) pending.push(day);
  }
  flush();
  return result.slice(0, limit);
}
