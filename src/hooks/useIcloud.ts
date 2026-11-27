import { useEffect, useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CALENDAR_ITEMS_KEY, OCCURRENCE_STATES_KEY } from "@/hooks/useCalendarItems";
import { SETTINGS_KEY, useSettingsMap } from "@/hooks/useSettings";
import { PROJECTS_KEY, TASKS_KEY } from "@/hooks/useTasks";
import { listHolidays, listIcloudCalendars, setCalendarShown, type Holiday } from "@/lib/db/icloud";
import { setSetting } from "@/lib/db/settings";
import { HOLIDAYS_ENABLED_KEY, HOLIDAYS_OBSERVANCES_KEY, refreshHolidays } from "@/lib/holidays";
import {
  getAccount,
  onSyncChanged,
  requestSync,
  SETTING_DEFAULT_CALENDAR,
  SETTING_LAST_SYNC,
  SETTING_TASKS,
  signIn,
  signOut,
  useSyncStatus,
} from "@/lib/icloud/sync";

export const ICLOUD_ACCOUNT_KEY = ["icloudAccount"] as const;
export const ICLOUD_CALENDARS_KEY = ["icloudCalendars"] as const;
export const HOLIDAYS_KEY = ["holidays"] as const;

const inApp = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export function useIcloudAccount() {
  return useQuery({
    queryKey: ICLOUD_ACCOUNT_KEY,
    queryFn: () => (inApp() ? getAccount() : Promise.resolve({ appleId: null, release: false })),
    staleTime: Infinity,
  });
}

export function useIcloudCalendars() {
  return useQuery({ queryKey: ICLOUD_CALENDARS_KEY, queryFn: listIcloudCalendars });
}

/** Calendars a new or edited event can be saved in: shown, writable, not the tasks calendar. */
export function useEventCalendars() {
  const account = useIcloudAccount();
  const calendars = useIcloudCalendars();
  const settings = useSettingsMap();
  return useMemo(() => {
    const connected = Boolean(account.data?.appleId);
    const list = connected ? (calendars.data ?? []).filter((c) => c.writable && c.shown && c.role !== "tasks") : [];
    const preferred = Number(settings.data?.[SETTING_DEFAULT_CALENDAR]);
    const defaultId = list.find((c) => c.id === preferred)?.id ?? list[0]?.id ?? null;
    return { connected, calendars: list, defaultId };
  }, [account.data, calendars.data, settings.data]);
}

/** Thai holidays to show, following the Settings switches. */
export function useVisibleHolidays(): Holiday[] {
  const settings = useSettingsMap();
  const query = useQuery({ queryKey: HOLIDAYS_KEY, queryFn: listHolidays });
  return useMemo(() => {
    const values = settings.data ?? {};
    if (values[HOLIDAYS_ENABLED_KEY] === "0") return [];
    const observances = values[HOLIDAYS_OBSERVANCES_KEY] === "1";
    return (query.data ?? []).filter((holiday) => observances || holiday.kind === "public");
  }, [settings.data, query.data]);
}

function useRefreshAll() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all(
      [ICLOUD_ACCOUNT_KEY, ICLOUD_CALENDARS_KEY, HOLIDAYS_KEY, CALENDAR_ITEMS_KEY, OCCURRENCE_STATES_KEY, SETTINGS_KEY].map(
        (queryKey) => queryClient.invalidateQueries({ queryKey }),
      ),
    );
}

export function useIcloudSignIn() {
  const refresh = useRefreshAll();
  return useMutation({
    mutationFn: ({ appleId, password }: { appleId: string; password: string }) => signIn(appleId, password),
    onSuccess: async () => {
      await refresh();
      void requestSync();
    },
  });
}

export function useIcloudSignOut() {
  const refresh = useRefreshAll();
  return useMutation({ mutationFn: signOut, onSuccess: refresh });
}

export function useSetCalendarShown() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, shown }: { id: number; shown: boolean }) => setCalendarShown(id, shown),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ICLOUD_CALENDARS_KEY }),
        queryClient.invalidateQueries({ queryKey: CALENDAR_ITEMS_KEY }),
      ]),
  });
}

/** Saves one sync setting (default calendar, tasks on/off, holiday switches). */
export function useSaveSyncSetting() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ key, value }: { key: string; value: string }) => {
      await setSetting(key, value);
      if (key === HOLIDAYS_ENABLED_KEY && value === "1") await refreshHolidays(true).catch(() => false);
    },
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: SETTINGS_KEY }),
        queryClient.invalidateQueries({ queryKey: HOLIDAYS_KEY }),
      ]),
  });
}

/** Not a mutation: a finished mutation itself starts a sync (see IcloudSyncService). */
export { requestSync, SETTING_DEFAULT_CALENDAR, SETTING_LAST_SYNC, SETTING_TASKS, useSyncStatus };

/** How often the calendar syncs while Daylight runs (also from the tray). */
const SYNC_EVERY_MS = 5 * 60 * 1000;
/** A change made in Daylight is sent this long after the last edit, so a burst of edits goes in one sync. */
const AFTER_EDIT_MS = 4000;

/**
 * Mounted once in Layout: syncs at start, every few minutes, when the window comes back into view, and
 * shortly after anything is changed in Daylight.
 */
export function IcloudSyncService() {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!inApp()) return;
    onSyncChanged(() => {
      for (const queryKey of [ICLOUD_CALENDARS_KEY, HOLIDAYS_KEY, CALENDAR_ITEMS_KEY, OCCURRENCE_STATES_KEY, SETTINGS_KEY, TASKS_KEY, PROJECTS_KEY]) {
        void queryClient.invalidateQueries({ queryKey });
      }
    });

    let lastRun = 0;
    const sync = () => {
      lastRun = Date.now();
      void requestSync();
    };
    const first = window.setTimeout(sync, 2500);
    const timer = window.setInterval(sync, SYNC_EVERY_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible" && Date.now() - lastRun > 60_000) sync();
    };
    document.addEventListener("visibilitychange", onVisible);

    let pending: number | undefined;
    const unsubscribe = queryClient.getMutationCache().subscribe((event) => {
      if (event.type !== "updated" || event.action.type !== "success") return;
      window.clearTimeout(pending);
      pending = window.setTimeout(sync, AFTER_EDIT_MS);
    });

    return () => {
      onSyncChanged(null);
      window.clearTimeout(first);
      window.clearTimeout(pending);
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      unsubscribe();
    };
  }, [queryClient]);

  return null;
}
