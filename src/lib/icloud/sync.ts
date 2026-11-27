/**
 * Two-way sync between Daylight's calendar and iCloud.
 *
 * 1. Calendars: the Apple ID's event calendars are mirrored into `icloud_calendars`.
 * 2. Pull: for each shown calendar whose version (ctag) moved, new and changed event files are read in and
 *    removed ones are removed here. An item changed on both sides goes to the newer edit.
 * 3. Push: Daylight items that are new or changed since the last sync are written to iCloud, deleted ones
 *    are deleted there, and tasks with a due date are copied into the "Daylight Tasks" calendar.
 *
 * Dev builds only write to "Daylight Dev" calendars, so testing never touches real events.
 */

import { invoke } from "@tauri-apps/api/core";
import { create } from "zustand";
import { todayString } from "@/lib/dates";
import { listSettings, setSetting, deleteSetting } from "@/lib/db/settings";
import { applyTaskFromCalendar, createTask, listTasks, setTaskDueDate, type Task } from "@/lib/db/tasks";
import {
  deleteChildItems,
  deleteIcloudLink,
  deleteItemRow,
  forgetIcloud,
  insertRemoteItem,
  listIcloudCalendars,
  listIcloudLinks,
  listSkippedDates,
  listSyncItems,
  removeIcloudCalendar,
  replaceSkippedDates,
  saveIcloudLink,
  setCalendarCtag,
  setCalendarItemColors,
  setItemCalendar,
  setLinkState,
  setTasksCalendar,
  updateRemoteItem,
  upsertIcloudCalendar,
  type IcloudCalendar,
  type IcloudLink,
  type SyncItem,
} from "@/lib/db/icloud";
import { refreshHolidays } from "@/lib/holidays";
import {
  createCalendar,
  DavError,
  deleteEvent,
  discoverCalendarHome,
  eventHref,
  fetchEtag,
  fetchEvents,
  listCalendars,
  listEventTags,
  putEvent,
  type RemoteCalendar,
} from "./caldav";
import { itemState, readEvent, readTask, taskState, writeItem, writeTask, type RemoteEvent } from "./mapping";

export const SETTING_HOME = "icloud.home";
export const SETTING_TAG = "icloud.installTag";
export const SETTING_DEFAULT_CALENDAR = "icloud.defaultCalendar";
export const SETTING_TASKS = "icloud.tasks";
export const SETTING_LAST_SYNC = "icloud.lastSync";

export interface IcloudAccount {
  appleId: string | null;
  release: boolean;
}

export function calendarNames(release: boolean) {
  return release
    ? { events: "Daylight", tasks: "Daylight Tasks" }
    : { events: "Daylight Dev", tasks: "Daylight Dev Tasks" };
}

/** Colours for the calendars Daylight makes (Apple's blue and purple). */
const EVENTS_COLOR = "#1badf8";
const TASKS_COLOR = "#cc73e1";

// ------------------------------------------------------------------------------------------------ status

interface SyncStatusState {
  running: boolean;
  /** ISO time of the last sync that finished without an error. */
  lastSync: string | null;
  error: string | null;
}

export const useSyncStatus = create<SyncStatusState>(() => ({ running: false, lastSync: null, error: null }));

export async function getAccount(): Promise<IcloudAccount> {
  return invoke<IcloudAccount>("icloud_account");
}

export async function signIn(appleId: string, password: string): Promise<void> {
  await invoke("icloud_sign_in", { appleId, password });
  await deleteSetting(SETTING_HOME);
}

/** Forgets the sign-in; events from iCloud leave Daylight, Daylight's own stay. */
export async function signOut(): Promise<void> {
  await invoke("icloud_sign_out");
  await forgetIcloud();
  for (const key of [SETTING_HOME, SETTING_DEFAULT_CALENDAR, SETTING_LAST_SYNC]) await deleteSetting(key);
  useSyncStatus.setState({ lastSync: null, error: null });
}

// ------------------------------------------------------------------------------------------------ running

let current: Promise<void> | null = null;
let queued = false;
let listener: (() => void) | null = null;

/** Called after every sync that may have changed data (the app refreshes its queries). */
export function onSyncChanged(callback: (() => void) | null) {
  listener = callback;
}

/** Starts a sync now, or right after the one that is running. */
export function requestSync(): Promise<void> {
  if (current) {
    queued = true;
    return current;
  }
  current = (async () => {
    do {
      queued = false;
      useSyncStatus.setState({ running: true });
      try {
        await runSync();
        useSyncStatus.setState({ error: null });
      } catch (error) {
        useSyncStatus.setState({ error: error instanceof Error ? error.message : String(error) });
      } finally {
        useSyncStatus.setState({ running: false });
        listener?.();
      }
    } while (queued);
  })().finally(() => {
    current = null;
  });
  return current;
}

async function runSync(): Promise<void> {
  // Holidays don't need an Apple ID; a failure there never stops the calendar sync.
  await refreshHolidays().catch(() => false);

  const account = await getAccount();
  if (!account.appleId) return;
  const settings = await listSettings();
  const names = calendarNames(account.release);

  let tag = settings[SETTING_TAG];
  if (!tag) {
    tag = crypto.randomUUID().slice(0, 8);
    await setSetting(SETTING_TAG, tag);
  }

  let home = settings[SETTING_HOME];
  let remote: RemoteCalendar[];
  try {
    if (!home) throw new DavError("no home yet", 404);
    remote = await listCalendars(home);
  } catch (error) {
    if (!(error instanceof DavError) || (error.status !== 404 && error.status !== 0)) throw error;
    home = await discoverCalendarHome();
    await setSetting(SETTING_HOME, home);
    remote = await listCalendars(home);
  }

  const session = new Session(account.release, names, home, tag, settings);
  await session.syncCalendars(remote);
  await session.pull(remote);
  await session.push();
  await setSetting(SETTING_LAST_SYNC, new Date().toISOString());
  useSyncStatus.setState({ lastSync: new Date().toISOString() });
}

// ------------------------------------------------------------------------------------------------ one sync

class Session {
  private calendars: IcloudCalendar[] = [];
  private problems: string[] = [];

  constructor(
    private readonly release: boolean,
    private readonly names: { events: string; tasks: string },
    private readonly home: string,
    private readonly tag: string,
    private readonly settings: Record<string, string>,
  ) {}

  /** Dev builds write only to their own calendars. */
  private writable(calendar: IcloudCalendar | undefined): calendar is IcloudCalendar {
    if (!calendar || !calendar.writable) return false;
    return this.release || calendar.name === this.names.events || calendar.name === this.names.tasks;
  }

  private get tasksEnabled(): boolean {
    return this.settings[SETTING_TASKS] !== "0";
  }

  async syncCalendars(remote: RemoteCalendar[]) {
    const seen = new Set<string>();
    for (const [position, calendar] of remote.entries()) {
      seen.add(calendar.href);
      const writable = calendar.writable && (this.release || calendar.name === this.names.events || calendar.name === this.names.tasks);
      const id = await upsertIcloudCalendar({ ...calendar, writable, position });
      await setCalendarItemColors(id, calendar.color);
    }
    for (const calendar of await listIcloudCalendars()) {
      if (!seen.has(calendar.href)) await removeIcloudCalendar(calendar.id);
    }
    this.calendars = await listIcloudCalendars();
  }

  /** Finds (or makes) one of Daylight's own calendars by name. */
  private async ensureCalendar(name: string, color: string): Promise<IcloudCalendar | undefined> {
    const existing = this.calendars.find((calendar) => calendar.name === name && calendar.writable);
    if (existing) return existing;
    try {
      const href = await createCalendar(this.home, name, color);
      await upsertIcloudCalendar({ href, name, color, writable: true, position: this.calendars.length });
      this.calendars = await listIcloudCalendars();
      return this.calendars.find((calendar) => calendar.href === href);
    } catch (error) {
      this.problems.push(
        `Couldn't make the “${name}” calendar on iCloud (${error instanceof Error ? error.message : String(error)}). ` +
          `Add a calendar named “${name}” on your iPhone, then sync again.`,
      );
      return undefined;
    }
  }

  private tasksCalendar(): IcloudCalendar | undefined {
    return this.calendars.find((calendar) => calendar.role === "tasks");
  }

  // -------------------------------------------------------------------------------------------- pull

  async pull(remote: RemoteCalendar[]) {
    const remoteByHref = new Map(remote.map((calendar) => [calendar.href, calendar]));
    let links = await listIcloudLinks();
    const items = new Map((await listSyncItems()).map((item) => [item.id, item]));
    const skipped = await listSkippedDates();
    const today = todayString();

    for (const calendar of this.calendars) {
      const remoteCalendar = remoteByHref.get(calendar.href);
      if (!remoteCalendar) continue;
      const isTasks = calendar.role === "tasks";
      if (isTasks && !this.tasksEnabled) continue;
      if (!calendar.shown && !isTasks) continue;
      if (calendar.ctag !== null && calendar.ctag === remoteCalendar.ctag) continue;

      const tags = await listEventTags(calendar.href);
      const calendarLinks = links.filter((link) => link.calendarId === calendar.id);
      const linkByHref = new Map(calendarLinks.map((link) => [link.href, link]));

      if (isTasks) {
        await this.pullTasks(calendar, tags, calendarLinks, today);
        await setCalendarCtag(calendar.id, remoteCalendar.ctag);
        continue;
      }

      const changed = [...tags].filter(([href, etag]) => linkByHref.get(href)?.etag !== etag).map(([href]) => href);
      const files = await fetchEvents(calendar.href, changed);
      const applied = new Set<string>();
      for (const [href, file] of files) {
        if (await this.applyRemote(calendar, href, file.etag, file.ics, linkByHref.get(href), items, skipped, links, today)) {
          applied.add(href);
        }
      }
      await this.recordStates(applied);

      // Gone from iCloud: gone here too.
      for (const link of calendarLinks) {
        if (tags.has(link.href)) continue;
        if (link.itemId !== null) await deleteItemRow(link.itemId);
        await deleteIcloudLink(link.id);
      }
      await setCalendarCtag(calendar.id, remoteCalendar.ctag);
      links = await listIcloudLinks();
    }
  }

  private async applyRemote(
    calendar: IcloudCalendar,
    href: string,
    etag: string,
    ics: string,
    link: IcloudLink | undefined,
    items: Map<number, SyncItem>,
    skipped: Map<number, string[]>,
    links: IcloudLink[],
    today: string,
  ): Promise<boolean> {
    const event = readEvent(ics, today);
    if (!event || event.isDaylightTask) return false;

    if (link && link.itemId !== null) {
      const item = items.get(link.itemId);
      if (item) {
        const localChanged = itemState(item, skipped.get(item.id) ?? []) !== link.localState;
        const localMs = Date.parse(item.updatedAt ?? item.createdAt);
        if (localChanged && !(event.modifiedMs !== null && event.modifiedMs > localMs)) {
          // Daylight's edit is newer: keep it, and push it over this version.
          await saveIcloudLink({ ...link, etag, ics });
          return false;
        }
        await this.writeLocal(item.id, event, calendar);
        await saveIcloudLink({ ...link, etag, ics });
        return true;
      }
    }
    if (link && link.itemId === null && link.taskId === null) {
      // Deleted in Daylight meanwhile: the push deletes this version.
      await saveIcloudLink({ ...link, etag, ics });
      return false;
    }

    // A file Daylight wrote before (e.g. the link was lost): join it back to its item.
    const own = new RegExp(`^daylight-item-(\\d+)-${this.tag}$`).exec(event.uid);
    if (own) {
      const itemId = Number(own[1]);
      if (items.has(itemId) && !links.some((other) => other.itemId === itemId)) {
        await saveIcloudLink({ calendarId: calendar.id, href, uid: event.uid, etag, ics, itemId, taskId: null, localState: "" });
        return false;
      }
    }

    const itemId = await insertRemoteItem(event.fields, { kind: event.kind, calendarId: calendar.id, color: calendar.color, parentId: null });
    await this.writeChildren(itemId, event, calendar);
    await saveIcloudLink({
      calendarId: calendar.id,
      href,
      uid: event.uid || href,
      etag,
      ics,
      itemId,
      taskId: null,
      localState: "",
    });
    return true;
  }

  /**
   * The tasks calendar, edited on the iPhone: a changed event changes its task (the newer edit wins), a
   * deleted one takes the task's due date away, and a new one becomes a task.
   */
  private async pullTasks(calendar: IcloudCalendar, tags: Map<string, string>, calendarLinks: IcloudLink[], today: string) {
    const tasks = new Map((await listTasks()).map((task) => [task.id, task]));
    const linkByHref = new Map(calendarLinks.map((link) => [link.href, link]));
    const linkedTasks = new Set((await listIcloudLinks()).filter((l) => l.taskId !== null).map((l) => l.taskId!));

    for (const link of calendarLinks) {
      if (tags.has(link.href)) continue;
      // Deleted on the iPhone: the task stays, without a due date (so it leaves the calendar on both sides).
      if (link.taskId !== null && tasks.get(link.taskId)?.dueDate) await setTaskDueDate(link.taskId, null);
      await deleteIcloudLink(link.id);
    }

    const changed = [...tags].filter(([href, etag]) => linkByHref.get(href)?.etag !== etag).map(([href]) => href);
    const files = await fetchEvents(calendar.href, changed);
    for (const [href, file] of files) {
      const remote = readTask(file.ics, today);
      if (!remote) continue;
      const link = linkByHref.get(href);
      try {
        if (link) {
          const task = link.taskId !== null ? tasks.get(link.taskId) : undefined;
          // Deleted in Daylight meanwhile: the push deletes this version.
          if (!task) {
            await saveIcloudLink({ ...link, etag: file.etag, ics: file.ics });
            continue;
          }
          const localChanged = taskState(task) !== link.localState;
          if (localChanged && !(remote.modifiedMs !== null && remote.modifiedMs > Date.parse(task.updatedAt))) {
            // Daylight's edit is newer: the push writes it over this version.
            await saveIcloudLink({ ...link, etag: file.etag, ics: file.ics });
            continue;
          }
          await applyTaskFromCalendar(task.id, remote);
          const updated = (await listTasks()).find((candidate) => candidate.id === task.id);
          await saveIcloudLink({ ...link, etag: file.etag, ics: file.ics, localState: updated ? taskState(updated) : "" });
          continue;
        }

        // Written by Daylight before (the link was lost): join it back to its task.
        const own = new RegExp(`^daylight-task-(\\d+)-${this.tag}$`).exec(remote.uid);
        if (own && tasks.has(Number(own[1])) && !linkedTasks.has(Number(own[1]))) {
          const taskId = Number(own[1]);
          linkedTasks.add(taskId);
          await saveIcloudLink({ calendarId: calendar.id, href, uid: remote.uid, etag: file.etag, ics: file.ics, itemId: null, taskId, localState: "" });
          continue;
        }

        // Added on the iPhone: a new task.
        const taskId = await createTask({
          title: remote.title,
          notes: remote.notes,
          status: remote.done ? "done" : "todo",
          priority: "medium",
          dueDate: remote.dueDate,
          dueTime: remote.dueTime,
          projectId: null,
          tags: [],
        });
        linkedTasks.add(taskId);
        const created = (await listTasks()).find((candidate) => candidate.id === taskId);
        await saveIcloudLink({
          calendarId: calendar.id,
          href,
          uid: remote.uid || href,
          etag: file.etag,
          ics: file.ics,
          itemId: null,
          taskId,
          localState: created ? taskState(created) : "",
        });
      } catch (error) {
        this.problems.push(`Task “${remote.title}”: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  private async writeLocal(itemId: number, event: RemoteEvent, calendar: IcloudCalendar) {
    await updateRemoteItem(itemId, event.fields, calendar.id, calendar.color);
    await this.writeChildren(itemId, event, calendar);
  }

  private async writeChildren(itemId: number, event: RemoteEvent, calendar: IcloudCalendar) {
    await replaceSkippedDates(itemId, event.fields.repeatRule === "none" && event.fields.occurrenceDates === null ? [] : event.skipped);
    await deleteChildItems(itemId);
    for (const override of event.overrides) {
      await insertRemoteItem(override.fields, { kind: event.kind, calendarId: calendar.id, color: calendar.color, parentId: itemId });
    }
  }

  /** After reading files in: remember each item as it now is here, so only later edits count as changes. */
  private async recordStates(hrefs: Set<string>) {
    if (hrefs.size === 0) return;
    const items = new Map((await listSyncItems()).map((item) => [item.id, item]));
    const skipped = await listSkippedDates();
    for (const link of await listIcloudLinks()) {
      if (!hrefs.has(link.href) || link.itemId === null) continue;
      const item = items.get(link.itemId);
      if (item) await setLinkState(link.id, itemState(item, skipped.get(item.id) ?? []));
    }
  }

  // -------------------------------------------------------------------------------------------- push

  async push() {
    const items = await listSyncItems();
    const skipped = await listSkippedDates();
    let links = await listIcloudLinks();
    const byId = new Map(this.calendars.map((calendar) => [calendar.id, calendar]));
    const linkByItem = new Map(links.filter((link) => link.itemId !== null).map((link) => [link.itemId!, link]));

    // The calendar Daylight's own events go into when they don't have one yet.
    let fallback: IcloudCalendar | undefined;
    const fallbackCalendar = async () => {
      if (fallback) return fallback;
      const chosen = byId.get(Number(this.settings[SETTING_DEFAULT_CALENDAR]));
      fallback = this.writable(chosen) ? chosen : await this.ensureCalendar(this.names.events, EVENTS_COLOR);
      if (fallback && !this.settings[SETTING_DEFAULT_CALENDAR]) {
        await setSetting(SETTING_DEFAULT_CALENDAR, String(fallback.id));
      }
      return fallback;
    };

    for (const item of items) {
      if (item.parentId !== null || item.locked) continue;
      const link = linkByItem.get(item.id);
      let calendar = item.calendarId !== null ? byId.get(item.calendarId) : undefined;
      if (!calendar) {
        if (item.source === "icloud" && link) continue;
        calendar = await fallbackCalendar();
        if (!calendar) continue;
        await setItemCalendar(item.id, calendar.id);
        item.calendarId = calendar.id;
      }
      if (!this.writable(calendar)) continue;
      const days = skipped.get(item.id) ?? [];
      const state = itemState(item, days);
      try {
        if (!link) await this.createRemote(item, days, calendar, state);
        else if (link.localState !== state) await this.updateRemote(item, days, calendar, link, state, byId);
      } catch (error) {
        this.problems.push(`“${item.title}”: ${error instanceof Error ? error.message : String(error)}`);
      }
    }

    // Deleted in Daylight (or its task was): delete on iCloud. Calendars Daylight may not write keep theirs.
    links = await listIcloudLinks();
    for (const link of links) {
      if (link.itemId !== null || link.taskId !== null) continue;
      if (this.writable(byId.get(link.calendarId))) await deleteEvent(link.href, link.etag);
      await deleteIcloudLink(link.id);
    }

    await this.pushTasks(byId);
    if (this.problems.length > 0) throw new Error(this.problems.slice(0, 3).join(" "));
  }

  private async createRemote(item: SyncItem, days: string[], calendar: IcloudCalendar, state: string) {
    const uid = `daylight-item-${item.id}-${this.tag}`;
    const href = eventHref(calendar.href, uid);
    const ics = writeItem(item, days, uid, null);
    const result = await putEvent(href, ics, null);
    if (!result.ok) {
      // Already there from an earlier sync: read it back in next time and join it up.
      await setCalendarCtag(calendar.id, null);
      return;
    }
    const etag = result.etag ?? (await fetchEtag(href));
    await saveIcloudLink({ calendarId: calendar.id, href, uid, etag, ics, itemId: item.id, taskId: null, localState: state });
  }

  private async updateRemote(
    item: SyncItem,
    days: string[],
    calendar: IcloudCalendar,
    link: IcloudLink,
    state: string,
    byId: Map<number, IcloudCalendar>,
  ) {
    const ics = writeItem(item, days, link.uid, link.ics || null);
    if (link.calendarId !== calendar.id) {
      // Moved to another calendar: write it there, then remove it from the old one.
      const href = eventHref(calendar.href, link.uid);
      const result = await putEvent(href, ics, null);
      if (!result.ok) return;
      if (this.writable(byId.get(link.calendarId))) await deleteEvent(link.href, link.etag);
      const etag = result.etag ?? (await fetchEtag(href));
      await saveIcloudLink({ ...link, calendarId: calendar.id, href, etag, ics, localState: state });
      return;
    }
    const result = await putEvent(link.href, ics, link.etag);
    if (!result.ok) {
      // Changed on the iPhone in the meantime: the next pull decides which edit wins.
      await setCalendarCtag(calendar.id, null);
      return;
    }
    const etag = result.etag ?? (await fetchEtag(link.href));
    await saveIcloudLink({ ...link, etag, ics, localState: state });
  }

  private async pushTasks(byId: Map<number, IcloudCalendar>) {
    const links = (await listIcloudLinks()).filter((link) => link.taskId !== null);
    if (!this.tasksEnabled) {
      for (const link of links) {
        if (this.writable(byId.get(link.calendarId))) await deleteEvent(link.href, link.etag);
        await deleteIcloudLink(link.id);
      }
      return;
    }
    let calendar = this.tasksCalendar();
    if (!calendar) {
      calendar = await this.ensureCalendar(this.names.tasks, TASKS_COLOR);
      if (!calendar) return;
      await setTasksCalendar(calendar.id);
      calendar = { ...calendar, role: "tasks" };
    }
    if (!this.writable(calendar)) return;

    const tasks = await listTasks();
    const linkByTask = new Map(links.map((link) => [link.taskId!, link]));
    for (const task of tasks) {
      const link = linkByTask.get(task.id);
      try {
        if (task.dueDate === null) {
          if (link) {
            await deleteEvent(link.href, link.etag);
            await deleteIcloudLink(link.id);
          }
          continue;
        }
        const state = taskState(task);
        if (link && link.localState === state && link.calendarId === calendar.id) continue;
        await this.putTask(task, calendar, link, state);
      } catch (error) {
        this.problems.push(`Task “${task.title}”: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  private async putTask(task: Task, calendar: IcloudCalendar, link: IcloudLink | undefined, state: string) {
    const uid = link?.uid ?? `daylight-task-${task.id}-${this.tag}`;
    const href = link && link.calendarId === calendar.id ? link.href : eventHref(calendar.href, uid);
    const ics = writeTask(task, uid);
    let result = await putEvent(href, ics, link && link.calendarId === calendar.id ? link.etag : null);
    if (!result.ok) {
      // Daylight owns these files: write over whatever is there now.
      result = await putEvent(href, ics, await fetchEtag(href));
      if (!result.ok) return;
    }
    if (link && link.calendarId !== calendar.id) await deleteEvent(link.href, link.etag).catch(() => undefined);
    const etag = result.etag ?? (await fetchEtag(href));
    await saveIcloudLink({ ...(link ?? {}), calendarId: calendar.id, href, uid, etag, ics, itemId: null, taskId: task.id, localState: state });
  }
}
