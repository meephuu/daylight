/**
 * Talking to iCloud's calendar server (CalDAV, RFC 4791). Requests go through the Rust side
 * (`icloud_request`), which adds the Apple ID's sign-in and only ever sends it to *.icloud.com.
 */

import { invoke } from "@tauri-apps/api/core";

export const ICLOUD_ROOT = "https://caldav.icloud.com/";

const NS = {
  dav: "DAV:",
  caldav: "urn:ietf:params:xml:ns:caldav",
  cs: "http://calendarserver.org/ns/",
  apple: "http://apple.com/ns/ical/",
};

interface DavResponse {
  status: number;
  body: string;
  etag: string | null;
}

export class DavError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function request(
  method: string,
  url: string,
  options: { headers?: [string, string][]; body?: string; contentType?: string } = {},
): Promise<DavResponse> {
  return invoke<DavResponse>("icloud_request", {
    method,
    url,
    headers: options.headers ?? [],
    body: options.body ?? null,
    contentType: options.contentType ?? null,
  });
}

function ensureOk(response: DavResponse, what: string): void {
  if (response.status >= 200 && response.status < 300) return;
  if (response.status === 401 || response.status === 403) {
    throw new DavError("iCloud no longer accepts the saved sign-in. Sign in again in Settings.", response.status);
  }
  throw new DavError(`${what}: iCloud answered ${response.status}.`, response.status);
}

function parseXml(text: string): Document {
  return new DOMParser().parseFromString(text, "application/xml");
}

function first(parent: Element | Document, ns: string, name: string): Element | null {
  return parent.getElementsByTagNameNS(ns, name)[0] ?? null;
}

function all(parent: Element | Document, ns: string, name: string): Element[] {
  return Array.from(parent.getElementsByTagNameNS(ns, name));
}

function resolve(href: string, base: string): string {
  return new URL(href.trim(), base).toString();
}

/** One <response> of a multistatus: its href and the properties that came back 200 OK. */
interface MultiStatusEntry {
  href: string;
  props: Element | null;
  status: number | null;
}

function multistatus(text: string, base: string): MultiStatusEntry[] {
  const doc = parseXml(text);
  return all(doc, NS.dav, "response").map((response) => {
    const href = first(response, NS.dav, "href")?.textContent ?? "";
    const okStat = all(response, NS.dav, "propstat").find((propstat) =>
      / 200 /.test(first(propstat, NS.dav, "status")?.textContent ?? ""),
    );
    const statusText = first(response, NS.dav, "status")?.textContent ?? "";
    const statusMatch = / (\d{3}) /.exec(statusText);
    return {
      href: resolve(href, base),
      props: okStat ? first(okStat, NS.dav, "prop") : null,
      status: statusMatch ? Number(statusMatch[1]) : null,
    };
  });
}

function propfindBody(props: string): string {
  return `<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:cs="http://calendarserver.org/ns/" xmlns:a="http://apple.com/ns/ical/"><d:prop>${props}</d:prop></d:propfind>`;
}

async function propfind(url: string, depth: "0" | "1", props: string): Promise<MultiStatusEntry[]> {
  const response = await request("PROPFIND", url, {
    headers: [["Depth", depth]],
    body: propfindBody(props),
  });
  ensureOk(response, "Reading calendars");
  return multistatus(response.body, url);
}

/** Finds the URL holding the Apple ID's calendars (asks the server once; the caller keeps it). */
export async function discoverCalendarHome(): Promise<string> {
  const root = await propfind(ICLOUD_ROOT, "0", "<d:current-user-principal/>");
  const principalHref = root
    .map((entry) => (entry.props ? first(entry.props, NS.dav, "current-user-principal") : null))
    .map((element) => (element ? first(element, NS.dav, "href")?.textContent : null))
    .find(Boolean);
  if (!principalHref) throw new DavError("iCloud didn't say where your calendars are.", 0);
  const principal = resolve(principalHref, ICLOUD_ROOT);
  const home = await propfind(principal, "0", "<c:calendar-home-set/>");
  const homeHref = home
    .map((entry) => (entry.props ? first(entry.props, NS.caldav, "calendar-home-set") : null))
    .map((element) => (element ? first(element, NS.dav, "href")?.textContent : null))
    .find(Boolean);
  if (!homeHref) throw new DavError("iCloud didn't say where your calendars are.", 0);
  return resolve(homeHref, principal);
}

export interface RemoteCalendar {
  href: string;
  name: string;
  /** "#RRGGBB" */
  color: string;
  /** The server lets this Apple ID change it (shared read-only calendars can't be). */
  writable: boolean;
  ctag: string | null;
  order: number;
}

function toHexColor(value: string | null | undefined): string {
  const match = /^#?([0-9a-fA-F]{6})/.exec(value?.trim() ?? "");
  return match ? `#${match[1].toLowerCase()}` : "#3b82f6";
}

/** The Apple ID's event calendars (Reminders lists and the inbox/outbox are left out). */
export async function listCalendars(home: string): Promise<RemoteCalendar[]> {
  const entries = await propfind(
    home,
    "1",
    "<d:resourcetype/><d:displayname/><a:calendar-color/><a:calendar-order/><cs:getctag/><d:current-user-privilege-set/><c:supported-calendar-component-set/>",
  );
  const calendars: RemoteCalendar[] = [];
  for (const entry of entries) {
    const props = entry.props;
    if (!props) continue;
    const type = first(props, NS.dav, "resourcetype");
    if (!type || !first(type, NS.caldav, "calendar")) continue;
    const components = all(props, NS.caldav, "comp").map((comp) => comp.getAttribute("name")?.toUpperCase());
    if (components.length > 0 && !components.includes("VEVENT")) continue;
    const privileges = first(props, NS.dav, "current-user-privilege-set");
    const writable =
      !privileges ||
      ["all", "write", "write-content", "bind"].some((name) => first(privileges, NS.dav, name) !== null);
    calendars.push({
      href: entry.href,
      name: first(props, NS.dav, "displayname")?.textContent?.trim() || "Calendar",
      color: toHexColor(first(props, NS.apple, "calendar-color")?.textContent),
      writable,
      ctag: first(props, NS.cs, "getctag")?.textContent?.trim() ?? null,
      order: Number(first(props, NS.apple, "calendar-order")?.textContent ?? 0) || 0,
    });
  }
  return calendars.sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
}

/** Makes a new event calendar on iCloud; returns its URL. */
export async function createCalendar(home: string, name: string, color: string): Promise<string> {
  const href = resolve(`${crypto.randomUUID().toUpperCase()}/`, home);
  const body = `<?xml version="1.0" encoding="utf-8"?><c:mkcalendar xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:a="http://apple.com/ns/ical/"><d:set><d:prop><d:displayname>${escapeXml(name)}</d:displayname><a:calendar-color>${color.toUpperCase()}FF</a:calendar-color><c:supported-calendar-component-set><c:comp name="VEVENT"/></c:supported-calendar-component-set></d:prop></d:set></c:mkcalendar>`;
  const response = await request("MKCALENDAR", href, { body });
  ensureOk(response, `Making the “${name}” calendar`);
  return href;
}

function escapeXml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Every event file in a calendar with its version tag. */
export async function listEventTags(calendarHref: string): Promise<Map<string, string>> {
  const body = `<?xml version="1.0" encoding="utf-8"?><c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><d:getetag/></d:prop><c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT"/></c:comp-filter></c:filter></c:calendar-query>`;
  const response = await request("REPORT", calendarHref, { headers: [["Depth", "1"]], body });
  ensureOk(response, "Reading events");
  const tags = new Map<string, string>();
  for (const entry of multistatus(response.body, calendarHref)) {
    const etag = entry.props ? first(entry.props, NS.dav, "getetag")?.textContent?.trim() : null;
    if (etag && entry.href !== calendarHref) tags.set(entry.href, etag);
  }
  return tags;
}

/** The files themselves, a batch at a time. */
export async function fetchEvents(calendarHref: string, hrefs: string[]): Promise<Map<string, { etag: string; ics: string }>> {
  const result = new Map<string, { etag: string; ics: string }>();
  for (let index = 0; index < hrefs.length; index += 50) {
    const batch = hrefs.slice(index, index + 50);
    const hrefXml = batch.map((href) => `<d:href>${escapeXml(new URL(href).pathname)}</d:href>`).join("");
    const body = `<?xml version="1.0" encoding="utf-8"?><c:calendar-multiget xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><d:getetag/><c:calendar-data/></d:prop>${hrefXml}</c:calendar-multiget>`;
    const response = await request("REPORT", calendarHref, { headers: [["Depth", "1"]], body });
    ensureOk(response, "Reading events");
    for (const entry of multistatus(response.body, calendarHref)) {
      if (!entry.props) continue;
      const ics = first(entry.props, NS.caldav, "calendar-data")?.textContent;
      const etag = first(entry.props, NS.dav, "getetag")?.textContent?.trim();
      if (ics && etag) result.set(entry.href, { etag, ics });
    }
  }
  return result;
}

export type PutResult = { ok: true; etag: string | null } | { ok: false; status: number };

/** Writes an event file. `etag` null = it must be new; otherwise only if it is still that version. */
export async function putEvent(href: string, ics: string, etag: string | null): Promise<PutResult> {
  const response = await request("PUT", href, {
    headers: [etag === null ? ["If-None-Match", "*"] : ["If-Match", etag]],
    body: ics,
    contentType: "text/calendar",
  });
  if (response.status === 412) return { ok: false, status: 412 };
  ensureOk(response, "Saving an event");
  return { ok: true, etag: response.etag };
}

/** The current version tag of one file (when a PUT answer didn't include it). */
export async function fetchEtag(href: string): Promise<string | null> {
  const entries = await propfind(href, "0", "<d:getetag/>");
  const props = entries[0]?.props;
  return props ? (first(props, NS.dav, "getetag")?.textContent?.trim() ?? null) : null;
}

/** Deletes an event file (already gone counts as done). */
export async function deleteEvent(href: string, etag: string | null): Promise<void> {
  const response = await request("DELETE", href, { headers: etag ? [["If-Match", etag]] : [] });
  if (response.status === 404 || response.status === 410) return;
  if (response.status === 412) {
    // Changed on another device since; delete whatever is there now.
    const again = await request("DELETE", href);
    if (again.status === 404 || again.status === 410) return;
    ensureOk(again, "Deleting an event");
    return;
  }
  ensureOk(response, "Deleting an event");
}

/** A file name for a new event in a calendar. */
export function eventHref(calendarHref: string, uid: string): string {
  return resolve(`${encodeURIComponent(uid.replace(/[^A-Za-z0-9@._-]/g, "-"))}.ics`, calendarHref);
}
