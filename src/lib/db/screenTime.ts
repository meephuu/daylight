import { z } from "zod";
import { getDb } from "./client";

/** An app Screen Time has seen in front (src-tauri screentime.rs names and keys it). */
export interface ScreenTimeApp {
  id: number;
  /** Lowercased .exe path, or "aumid:<app id>" for a Store app. */
  key: string;
  /** What its icon is drawn from: the .exe path or "shell:AppsFolder\<app id>". */
  target: string;
  name: string;
  /** data: URL; "" when Windows has no icon for it; null when not read yet. */
  icon: string | null;
}

/** Seconds in one app during one Bangkok hour. */
export interface ScreenTimeUsage {
  appId: number;
  /** "YYYY-MM-DD" (Bangkok). */
  day: string;
  hour: number;
  seconds: number;
}

/** What the tracker hands over (screen_time_drain). */
export interface ScreenTimeDrained {
  key: string;
  target: string;
  name: string;
  day: string;
  hour: number;
  seconds: number;
}

const appRow = z.object({
  id: z.number(),
  app_key: z.string(),
  target: z.string(),
  name: z.string(),
  icon: z.string().nullable(),
});

const usageRow = z.object({
  app_id: z.number(),
  day: z.string(),
  hour: z.number(),
  seconds: z.number(),
});

export async function listScreenTimeApps(): Promise<ScreenTimeApp[]> {
  const db = await getDb();
  const rows = await db.select<unknown[]>("SELECT id, app_key, target, name, icon FROM screen_time_apps");
  return rows.map((row) => {
    const app = appRow.parse(row);
    return { id: app.id, key: app.app_key, target: app.target, name: app.name, icon: app.icon };
  });
}

/** Every hour with time in it between two Bangkok days, both included. */
export async function listScreenTimeUsage(fromDay: string, toDay: string): Promise<ScreenTimeUsage[]> {
  const db = await getDb();
  const rows = await db.select<unknown[]>(
    "SELECT app_id, day, hour, seconds FROM screen_time_usage WHERE day BETWEEN $1 AND $2",
    [fromDay, toDay],
  );
  return rows.map((row) => {
    const usage = usageRow.parse(row);
    return { appId: usage.app_id, day: usage.day, hour: usage.hour, seconds: usage.seconds };
  });
}

/** Adds what the tracker counted: each app is created the first time it is seen, seconds add up per hour. */
export async function addScreenTime(rows: ScreenTimeDrained[]): Promise<void> {
  if (rows.length === 0) return;
  const db = await getDb();
  for (const row of rows) {
    await db.execute(
      `INSERT INTO screen_time_apps (app_key, target, name) VALUES ($1, $2, $3)
       ON CONFLICT(app_key) DO UPDATE SET target = excluded.target, name = excluded.name`,
      [row.key, row.target, row.name],
    );
    await db.execute(
      `INSERT INTO screen_time_usage (app_id, day, hour, seconds)
       SELECT id, $2, $3, $4 FROM screen_time_apps WHERE app_key = $1
       ON CONFLICT(app_id, day, hour) DO UPDATE SET seconds = seconds + excluded.seconds`,
      [row.key, row.day, row.hour, row.seconds],
    );
  }
}

/** Saves an app's icon once it has been read from Windows ("" = it has none, so it is not asked again). */
export async function setScreenTimeIcon(id: number, icon: string): Promise<void> {
  const db = await getDb();
  await db.execute("UPDATE screen_time_apps SET icon = $1 WHERE id = $2", [icon, id]);
}
