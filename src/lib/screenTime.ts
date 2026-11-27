import { addDays, format, parseISO, startOfWeek } from "date-fns";
import type { ScreenTimeApp, ScreenTimeUsage } from "@/lib/db/screenTime";

export type ScreenTimeRange = "day" | "week";

/** 0 -> "0m", 40 -> "<1m", 3720 -> "1h 2m". */
export function formatScreenTime(seconds: number): string {
  if (seconds <= 0) return "0m";
  if (seconds < 60) return "<1m";
  const minutes = Math.round(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest}m`;
  return rest === 0 ? `${hours}h` : `${hours}h ${rest}m`;
}

const dayString = (date: Date) => format(date, "yyyy-MM-dd");

/** The Sunday a week starts on (weeks start on Sunday). */
export function weekStart(day: string): string {
  return dayString(startOfWeek(parseISO(day), { weekStartsOn: 0 }));
}

export function shiftDay(day: string, days: number): string {
  return dayString(addDays(parseISO(day), days));
}

/** The days a period covers: one day, or Sunday to Saturday. */
export function periodDays(range: ScreenTimeRange, anchor: string): string[] {
  if (range === "day") return [anchor];
  const sunday = weekStart(anchor);
  return Array.from({ length: 7 }, (_, index) => shiftDay(sunday, index));
}

export interface AppTotal {
  app: ScreenTimeApp;
  seconds: number;
}

/** Apps ranked by time over the given usage, most first. */
export function totalsByApp(usage: ScreenTimeUsage[], appsById: Map<number, ScreenTimeApp>): AppTotal[] {
  const seconds = new Map<number, number>();
  for (const row of usage) seconds.set(row.appId, (seconds.get(row.appId) ?? 0) + row.seconds);
  const totals: AppTotal[] = [];
  for (const [appId, total] of seconds) {
    const app = appsById.get(appId);
    if (app && total > 0) totals.push({ app, seconds: total });
  }
  return totals.sort((a, b) => b.seconds - a.seconds || a.app.name.localeCompare(b.app.name));
}

/** Seconds in each hour of one day (24 values). */
export function totalsByHour(usage: ScreenTimeUsage[], day: string): number[] {
  const hours = new Array<number>(24).fill(0);
  for (const row of usage) if (row.day === day) hours[row.hour] = (hours[row.hour] ?? 0) + row.seconds;
  return hours;
}

/** Seconds on each of the given days. */
export function totalsByDay(usage: ScreenTimeUsage[], days: string[]): number[] {
  const byDay = new Map<string, number>();
  for (const row of usage) byDay.set(row.day, (byDay.get(row.day) ?? 0) + row.seconds);
  return days.map((day) => byDay.get(day) ?? 0);
}

/** Seconds per Screen Time key (for ordering Quick Access by use). */
export function totalsByKey(usage: ScreenTimeUsage[], appsById: Map<number, ScreenTimeApp>): Map<string, number> {
  const byKey = new Map<string, number>();
  for (const row of usage) {
    const app = appsById.get(row.appId);
    if (app) byKey.set(app.key, (byKey.get(app.key) ?? 0) + row.seconds);
  }
  return byKey;
}
