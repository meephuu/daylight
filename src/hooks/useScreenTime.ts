import { useEffect, useMemo } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { bangkokToday } from "@/lib/bangkok";
import type { AppShortcut } from "@/lib/db/appShortcuts";
import {
  addScreenTime,
  listScreenTimeApps,
  listScreenTimeUsage,
  setScreenTimeIcon,
  type ScreenTimeDrained,
} from "@/lib/db/screenTime";
import { shiftDay, totalsByKey } from "@/lib/screenTime";

export const SCREEN_TIME_KEY = ["screenTime"] as const;

const inApp = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/** How often the counted time is written to the database. */
const DRAIN_MS = 30_000;

export function useScreenTimeApps() {
  return useQuery({ queryKey: [...SCREEN_TIME_KEY, "apps"], queryFn: listScreenTimeApps });
}

export function useScreenTimeUsage(fromDay: string, toDay: string) {
  return useQuery({
    queryKey: [...SCREEN_TIME_KEY, "usage", fromDay, toDay],
    queryFn: () => listScreenTimeUsage(fromDay, toDay),
  });
}

/**
 * Writes Screen Time to the database: every half minute it takes what the tracker counted (src-tauri
 * screentime.rs, which keeps counting while the window is hidden in the tray) and adds it, then reads the
 * icon of any app seen for the first time. Mount once, in the layout.
 */
export function ScreenTimeService() {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!inApp()) return;
    let busy = false;
    const run = async () => {
      if (busy) return;
      busy = true;
      try {
        const rows = await invoke<ScreenTimeDrained[]>("screen_time_drain");
        if (rows.length > 0) {
          await addScreenTime(rows);
          const apps = await listScreenTimeApps();
          for (const app of apps.filter((candidate) => candidate.icon === null)) {
            const icon = await invoke<string | null>("launcher_app_icon", { target: app.target, size: 64 }).catch(() => null);
            await setScreenTimeIcon(app.id, icon ?? "");
          }
          await queryClient.invalidateQueries({ queryKey: SCREEN_TIME_KEY });
        }
      } catch {
        // Best effort: what was not written stays counted in the tracker for the next round.
      } finally {
        busy = false;
      }
    };
    void run();
    const timer = window.setInterval(() => void run(), DRAIN_MS);
    return () => window.clearInterval(timer);
  }, [queryClient]);
  return null;
}

/** How many days of Screen Time "Most used" looks at. */
const RECENT_DAYS = 7;

/**
 * Seconds each Quick Access shortcut's app was used over the last 7 days, by shortcut id. Apps are matched
 * through the app they open (Windows resolves Start menu entries and .lnk files to the program), else by
 * name. Websites have no Screen Time of their own (the browser gets it).
 */
export function useShortcutScreenTime(shortcuts: AppShortcut[], enabled: boolean): Map<number, number> {
  const today = bangkokToday();
  const appShortcuts = useMemo(() => shortcuts.filter((shortcut) => shortcut.kind === "app"), [shortcuts]);
  const targets = useMemo(() => appShortcuts.map((shortcut) => shortcut.target), [appShortcuts]);
  const keys = useQuery({
    queryKey: [...SCREEN_TIME_KEY, "keys", targets],
    queryFn: () => invoke<(string | null)[]>("screen_time_keys", { targets }),
    enabled: enabled && inApp() && targets.length > 0,
    staleTime: Infinity,
  });
  const apps = useQuery({ queryKey: [...SCREEN_TIME_KEY, "apps"], queryFn: listScreenTimeApps, enabled });
  const usage = useQuery({
    queryKey: [...SCREEN_TIME_KEY, "usage", shiftDay(today, -(RECENT_DAYS - 1)), today],
    queryFn: () => listScreenTimeUsage(shiftDay(today, -(RECENT_DAYS - 1)), today),
    enabled,
  });

  return useMemo(() => {
    const result = new Map<number, number>();
    if (!apps.data || !usage.data) return result;
    const appsById = new Map(apps.data.map((app) => [app.id, app]));
    const byKey = totalsByKey(usage.data, appsById);
    const byName = new Map<string, number>();
    for (const app of apps.data) {
      const seconds = byKey.get(app.key) ?? 0;
      const name = app.name.toLocaleLowerCase();
      byName.set(name, (byName.get(name) ?? 0) + seconds);
    }
    appShortcuts.forEach((shortcut, index) => {
      const key = keys.data?.[index] ?? null;
      const seconds = (key ? byKey.get(key) : undefined) ?? byName.get(shortcut.name.toLocaleLowerCase()) ?? 0;
      if (seconds > 0) result.set(shortcut.id, seconds);
    });
    return result;
  }, [apps.data, usage.data, keys.data, appShortcuts]);
}
