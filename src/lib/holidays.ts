/**
 * Thai public holidays (and observances such as Valentine's Day), from Google's public English calendar
 * of Thai holidays. Apple only publishes Thailand's holidays in Thai. Fetched about once a week.
 */

import { invoke } from "@tauri-apps/api/core";
import { parseIcs, parseTimeProp, prop, textProp } from "@/lib/ical";
import { listHolidays, replaceHolidays, type Holiday } from "@/lib/db/icloud";
import { listSettings, setSetting } from "@/lib/db/settings";

export const HOLIDAYS_ENABLED_KEY = "holidays.enabled";
export const HOLIDAYS_OBSERVANCES_KEY = "holidays.observances";
const FETCHED_KEY = "holidays.fetchedAt";
const REFRESH_MS = 7 * 24 * 60 * 60 * 1000;

export function parseHolidayFeed(text: string): Holiday[] {
  const calendar = parseIcs(text);
  if (!calendar) return [];
  const result: Holiday[] = [];
  for (const event of calendar.components) {
    if (event.name !== "VEVENT") continue;
    const start = parseTimeProp(prop(event, "DTSTART"));
    const name = textProp(event, "SUMMARY").trim();
    if (!start || !name) continue;
    const description = textProp(event, "DESCRIPTION").toLowerCase();
    result.push({ date: start.date, name, kind: description.startsWith("public holiday") ? "public" : "observance" });
  }
  return result;
}

/** Fetches the feed when it hasn't been for a week (or `force`). Returns true when the list changed. */
export async function refreshHolidays(force = false): Promise<boolean> {
  const settings = await listSettings();
  if (settings[HOLIDAYS_ENABLED_KEY] === "0") return false;
  const fetchedAt = Date.parse(settings[FETCHED_KEY] ?? "");
  if (!force && Number.isFinite(fetchedAt) && Date.now() - fetchedAt < REFRESH_MS && (await listHolidays()).length > 0) {
    return false;
  }
  const holidays = parseHolidayFeed(await invoke<string>("holiday_feed"));
  // An empty or broken answer never wipes the list that is already there.
  if (holidays.length === 0) return false;
  await replaceHolidays(holidays);
  await setSetting(FETCHED_KEY, new Date().toISOString());
  return true;
}
